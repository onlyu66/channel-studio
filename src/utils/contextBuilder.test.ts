import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHANNEL_SEARCH_DEBOUNCE_MS,
  applyBackupImport,
  buildAgentContextXml,
  buildBackupPayload,
  buildCalendarItemsCsvContent,
  buildChannelSearchLoadingMeta,
  buildDayIdeaSuggestionTaskPrompt,
  buildGoalFulfillmentChartData,
  canRunAgentStep,
  compactApprovedContextToBudget,
  computeAgentProcessingProgress,
  computeChannelHoverMetadata,
  computeElapsedSecondsFromStart,
  createDebouncedSearchUpdater,
  createDefaultChannelProfile,
  deduplicateChannelCalendarItems,
  detectCalendarItemConflicts,
  escapeCsvCell,
  evaluateSuspiciousLogEntry,
  executeWithPermissionBackoff,
  extractCalendarItemsFromPlannerOutput,
  extractSuggestedDayIdeasFromPlannerResult,
  filterChannelsBySearchQuery,
  findEmptyCalendarDays,
  formatDiagnosticEntryForClipboard,
  getChannelSearchMatchFields,
  getDependentAgentsToMarkStale,
  isChannelSearchDebouncePending,
  isChannelSearchShortcutEvent,
  isPermissionError,
  isPlatformProfileStale,
  isValidFirestoreUid,
  normalizeSearchTextVN,
  parseAndValidateAgentJson,
  parseNumericMetricValue,
  previewBackupPayload,
  reconcileCalendarItemsWithPlannerOutput,
  reconcileWorkspaceForAuthenticatedUser,
  reorderCalendarItemsByDragDrop,
  resolveCalendarItemOriginMeta,
  resolveDefaultDrawerStepSubViewMode,
  resolveEffectiveFirestoreUid,
  resolvePersistedChannelId,
  resolveRecentChannels,
  shiftIsoDateByDays,
  updateRecentChannelIds,
  DEFAULT_AUTOCOMPLETE_PAGE_LIMIT,
  DEFAULT_SEARCH_DEBOUNCE_MS,
  buildCalendarItemSearchOptions,
  buildChannelSearchOptions,
  buildPlatformSearchOptions,
  computeAutocompleteKeyNavigation,
  createLatestRequestGuard,
  searchAndPaginateOptions,
  shouldTriggerTrimmedSearch,
  canonicalJsonStringify,
  computeAgentInputHash,
  computeSearchCacheKey,
  computeSevenDayAgentStats,
  isLikelyTruncatedJson,
  repairMalformedAgentJson,
  shouldSuggestQaDeepSearch
} from './contextBuilder';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import {
  DEFAULT_AGENTS_CONFIG,
  getEffectiveAgentConfig
} from '../config/agents.config';
import {
  lowerThinkingTierByOneStep,
  resolveThinkingParameterForModel
} from '../config/models.config';
import {
  OPTIMIZATION_CONSTANTS,
  setBaselineMeasurementMode,
  updateOptimizationFlags
} from '../config/optimization.config';
import {
  getPacificDateId,
  getFirestoreMetricsSnapshot,
  recordFirestoreRead,
  recordFirestoreWrite,
  recordFirestoreRealtimeUpdate,
  registerActiveFirestoreListener,
  unregisterActiveFirestoreListener,
  resetFirestoreSessionMetrics,
  simulateFirestoreBudgetUsageForTest
} from './firestoreMetrics';
import {
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary,
  computeChangedChannelFields,
  computeEffectiveOutputStatus,
  computeOutputBasedOnVersions,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary
} from '../lib/data/schemas';
import {
  clearUnsavedOutputsBuffer,
  enqueueUnsavedAgentOutput,
  getUnsavedOutputsBuffer,
  removeUnsavedAgentOutput,
  translateFirestoreErrorToVietnamese
} from '../lib/data/errors';
import { AgentId, AgentOutput, CalendarItem, Channel, MetricEntry, UsageCallRecord, WinningItem } from '../types/domain';

test('8 preset platform profiles have needsVerification=true and empty policy thresholds', () => {
  const presets = getPresetPlatformProfiles('user1');
  assert.equal(presets.length, 8);
  const defaultPlat = presets.find((p) => p.isDefault);
  assert.ok(defaultPlat, 'Must have a default platform');
  assert.equal(defaultPlat.id, 'facebook');

  for (const p of presets) {
    assert.equal(p.needsVerification, true);
    assert.equal(p.restrictions, '');
    assert.equal(p.monetization, '');
    assert.equal(p.lastCheckedAt, null);
    const staleCheck = isPlatformProfileStale(p);
    assert.equal(staleCheck.needsWarning, true);
    assert.equal(staleCheck.reason, 'Chưa xác nhận trên nguồn chính thức');
  }
});

test('T4: Pipeline order locking blocks Strategy until Research is approved', () => {
  const outputs: AgentOutput[] = [];
  // Initially Strategy is locked
  const lock1 = canRunAgentStep('strategy', outputs);
  assert.equal(lock1.allowed, false);
  assert.deepEqual(lock1.missingDependencies, ['research']);

  // Research ran but awaiting_approval -> Strategy still locked
  const draftResearch: AgentOutput = {
    id: 'out_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'research',
    itemId: null,
    version: 1,
    status: 'awaiting_approval',
    inherited: false,
    notes: '',
    result: {
      core: { niche_summary: 'Test', audience_pain_points: [], content_angles: [] },
      platform: { competitors: [], format_trends: [] },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: new Date().toISOString(),
    approvedAt: null
  };
  outputs.push(draftResearch);

  const lock2 = canRunAgentStep('strategy', outputs);
  assert.equal(lock2.allowed, false);

  // Approve Research -> Strategy is unlocked
  draftResearch.status = 'approved';
  draftResearch.approvedAt = new Date().toISOString();

  const lock3 = canRunAgentStep('strategy', outputs);
  assert.equal(lock3.allowed, true);
});

test('Re-approving Research marks Strategy and downstream steps as stale', () => {
  const dependents = getDependentAgentsToMarkStale('research');
  assert.ok(dependents.includes('strategy'));
  assert.ok(dependents.includes('planner'));
});

test('T3 & T5: buildAgentContextXml reflects platform profile edits, approved outputs only, and redo notes', () => {
  const presets = getPresetPlatformProfiles('u1');
  const editedPlatform = {
    ...presets[0],
    hookGuidelines: 'Hook đặc biệt đã chỉnh sửa cho bài kiểm thử T3'
  };

  const channel: Channel = {
    id: 'ch_1',
    ownerId: 'u1',
    name: 'Kênh A',
    platformId: editedPlatform.id,
    channelType: editedPlatform.channelTypes[0],
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const approvedResearch: AgentOutput = {
    id: 'out_v1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'research',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    result: {
      core: { niche_summary: 'Bản đã duyệt v1', audience_pain_points: ['Đau 1'], content_angles: [] },
      platform: { competitors: [], format_trends: [] },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: new Date().toISOString(),
    approvedAt: new Date().toISOString()
  };

  const unapprovedResearchV2: AgentOutput = {
    ...approvedResearch,
    id: 'out_v2',
    version: 2,
    status: 'awaiting_approval',
    result: {
      ...approvedResearch.result,
      core: { niche_summary: 'Bản CHƯA duyệt v2 không được xuất hiện', audience_pain_points: [], content_angles: [] }
    }
  };

  const { contextXml } = buildAgentContextXml({
    agentId: 'strategy',
    channel,
    platformProfile: editedPlatform,
    approvedOutputs: [approvedResearch, unapprovedResearchV2],
    notes: 'Ghi chú làm lại T5: Tập trung vào tệp người đi làm bận rộn'
  });

  assert.ok(contextXml.includes('<channel_profile>'));
  assert.ok(contextXml.includes('<platform_profile>'));
  assert.ok(contextXml.includes('<approved_context>'));
  assert.ok(contextXml.includes('<task>'));
  assert.ok(contextXml.includes('Hook đặc biệt đã chỉnh sửa cho bài kiểm thử T3'));
  assert.ok(contextXml.includes('Bản đã duyệt v1'));
  assert.ok(!contextXml.includes('Bản CHƯA duyệt v2 không được xuất hiện'));
  assert.ok(contextXml.includes('Ghi chú làm lại T5: Tập trung vào tệp người đi làm bận rộn'));
});

test('T13: parseAndValidateAgentJson strips markdown fences and validates required keys', () => {
  const validRaw = '```json\n' + JSON.stringify({
    core: {
      niche_summary: 'Tóm tắt ngách',
      audience_pain_points: ['Vấn đề 1'],
      content_angles: []
    },
    platform: {
      competitors: [],
      format_trends: ['Xu hướng 1']
    },
    assumptions: ['Giả định 1'],
    verify_next: ['Kiểm chứng 1'],
    sources: [{ title: 'Nguồn 1', url: 'https://example.com' }]
  }) + '\n```';

  const res1 = parseAndValidateAgentJson(validRaw, 'research');
  assert.equal(res1.valid, true);

  const missingKeyRaw = JSON.stringify({
    core: { niche_summary: 'Thiếu trường' },
    platform: {}
  });
  const res2 = parseAndValidateAgentJson(missingKeyRaw, 'research');
  assert.equal(res2.valid, false);
  if (!res2.valid) {
    assert.ok(res2.error.includes('core.audience_pain_points'));
  }
});

test('T10: Backup export -> preview -> import restores full data and contains no secrets', () => {
  const presets = getPresetPlatformProfiles('u1');
  const ch: Channel = {
    id: 'ch_test',
    ownerId: 'u1',
    name: 'Kênh Sao Lưu',
    platformId: presets[0].id,
    channelType: presets[0].channelTypes[0],
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const payload = buildBackupPayload({
    exportScope: 'account',
    channels: [ch],
    outputs: [],
    items: [],
    winning: [],
    metrics: [],
    platformProfiles: presets,
    agentConfigs: []
  });

  const jsonStr = JSON.stringify(payload);
  assert.ok(!jsonStr.includes('GEMINI_API_KEY'));
  assert.ok(!jsonStr.includes('ALLOWED_EMAILS'));

  const { preview, payload: parsedPayload } = previewBackupPayload(jsonStr, []);
  assert.equal(preview.valid, true);
  assert.equal(preview.counts.channels, 1);
  assert.ok(parsedPayload);

  const restored = applyBackupImport({
    mode: 'replace',
    ownerId: 'u1',
    incoming: parsedPayload!,
    existing: {
      channels: [],
      outputs: [],
      items: [],
      winning: [],
      metrics: [],
      platformProfiles: [],
      agentConfigs: []
    }
  });

  assert.equal(restored.channels.length, 1);
  assert.equal(restored.channels[0].name, 'Kênh Sao Lưu');
});

test('Phase 2: extractCalendarItemsFromPlannerOutput maps Planner ideas and calendar entries', () => {
  const plannerOutput: AgentOutput = {
    id: 'out_plan_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'planner',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    result: {
      core: {
        ideas: [
          { id: 'idea_1', pillar: 'Giáo dục', idea: 'Chủ đề ngày 1', goal: 'tiếp cận' },
          { id: 'idea_2', pillar: 'Chuyển đổi', idea: 'Chủ đề ngày 2', goal: 'chuyển đổi' }
        ]
      },
      platform: {
        calendar: [
          { day: 1, idea_id: 'idea_1', topic: 'Chủ đề ngày 1', format_id: 'reels_60s' },
          { day: 2, idea_id: 'idea_2', topic: 'Chủ đề ngày 2', format_id: 'carousel' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: new Date().toISOString(),
    approvedAt: new Date().toISOString()
  };

  const items = extractCalendarItemsFromPlannerOutput({
    plannerOutput,
    ownerId: 'u1',
    channelId: 'ch_1',
    defaultFormatId: 'reels_default'
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'item_ch_1_d1');
  assert.equal(items[0].day, 1);
  assert.equal(items[0].topic, 'Chủ đề ngày 1');
  assert.equal(items[0].pillar, 'Giáo dục');
  assert.equal(items[0].formatId, 'reels_60s');
  assert.equal(items[0].origin, 'planner');
  assert.equal(items[0].status, 'idea');
  assert.equal(items[1].id, 'item_ch_1_d2');
  assert.equal(items[1].day, 2);
  assert.equal(items[1].formatId, 'carousel');

  // Verify calendarSummary & calendarCounts round-trip in buildPipelineStateSummary (Mục 3.1)
  const summaryWithCalendar = buildPipelineStateSummary({
    ownerId: 'u1',
    channelId: 'ch_1',
    platformId: 'facebook',
    outputs: [plannerOutput],
    items
  });
  assert.equal(summaryWithCalendar.steps.planner?.status, 'approved');
  assert.equal(summaryWithCalendar.steps.planner?.outputId, 'out_plan_1');
  assert.equal(summaryWithCalendar.calendarCounts?.total, 2);
  assert.equal(summaryWithCalendar.calendarCounts?.idea, 2);
  assert.equal(summaryWithCalendar.calendarSummary?.length, 2);

  const restoredItems = extractItemsFromPipelineStateSummary(summaryWithCalendar, 'u1');
  assert.equal(restoredItems.length, 2);
  assert.equal(restoredItems[0].id, 'item_ch_1_d1');
  assert.equal(restoredItems[0].topic, 'Chủ đề ngày 1');
  assert.equal(restoredItems[1].id, 'item_ch_1_d2');
});

test('Phase 2: Item-scoped pipeline dependency checking (script -> packaging -> production -> qa)', () => {
  const approvedStrategy: AgentOutput = {
    id: 'out_strat',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    result: {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: new Date().toISOString(),
    approvedAt: new Date().toISOString()
  };

  // With Strategy approved, Script for item_1 is unlocked, Packaging is locked
  assert.equal(canRunAgentStep('script', [approvedStrategy], 'item_1').allowed, true);
  assert.equal(canRunAgentStep('packaging', [approvedStrategy], 'item_1').allowed, false);

  const approvedScriptItem1: AgentOutput = {
    ...approvedStrategy,
    id: 'out_script_1',
    agentId: 'script',
    itemId: 'item_1'
  };

  // Packaging unlocked for item_1, but still locked for item_2; Production requires both script and packaging
  assert.equal(canRunAgentStep('packaging', [approvedStrategy, approvedScriptItem1], 'item_1').allowed, true);
  assert.equal(canRunAgentStep('production', [approvedStrategy, approvedScriptItem1], 'item_1').allowed, false);
  assert.equal(canRunAgentStep('packaging', [approvedStrategy, approvedScriptItem1], 'item_2').allowed, false);
  assert.equal(canRunAgentStep('qa', [approvedStrategy, approvedScriptItem1], 'item_1').allowed, false);

  const approvedPkgItem1: AgentOutput = {
    ...approvedStrategy,
    id: 'out_pkg_1',
    agentId: 'packaging',
    itemId: 'item_1'
  };

  // Production is now unlocked for item_1
  assert.equal(
    canRunAgentStep('production', [approvedStrategy, approvedScriptItem1, approvedPkgItem1], 'item_1').allowed,
    true
  );

  const approvedProdItem1: AgentOutput = {
    ...approvedStrategy,
    id: 'out_prod_1',
    agentId: 'production',
    itemId: 'item_1'
  };

  assert.equal(
    canRunAgentStep('qa', [approvedStrategy, approvedScriptItem1, approvedPkgItem1, approvedProdItem1], 'item_1').allowed,
    true
  );
});

test('Phase 2: buildAgentContextXml injects calendar_item, winning_library, and metrics_history', () => {
  const presets = getPresetPlatformProfiles('u1');
  const channel: Channel = {
    id: 'ch_1',
    ownerId: 'u1',
    name: 'Kênh B',
    platformId: presets[0].id,
    channelType: presets[0].channelTypes[0],
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const calItem: CalendarItem = {
    id: 'item_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    day: 5,
    topic: 'Bí quyết giữ chân 3 giây đầu',
    formatId: 'reels_60s',
    goal: 'Tăng giữ chân',
    pillar: 'Kỹ thuật',
    origin: 'planner',
    status: 'in_progress',
    publishedAt: null,
    publishedUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const winItem: WinningItem = {
    id: 'win_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    sourceItemId: 'item_1',
    hook: 'Đừng bao giờ mở đầu video bằng câu chào hỏi!',
    summary: 'Phân tích lỗi 3 giây đầu',
    whyItWorked: 'Đánh trúng nỗi đau người làm kênh mới',
    metricsNote: 'Retention 78%',
    createdAt: new Date().toISOString()
  };

  const metricEntry: MetricEntry = {
    id: 'met_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    date: '2026-04-07',
    period: 'Tuần 1 Tháng 4',
    values: { reach: 45000, retention_3s: '72%' },
    notes: 'Video ngày 5 đạt 30k view',
    createdAt: new Date().toISOString()
  };

  const scriptCtx = buildAgentContextXml({
    agentId: 'script',
    channel,
    platformProfile: presets[0],
    approvedOutputs: [],
    itemId: 'item_1',
    calendarItem: calItem,
    winningItems: [winItem]
  });

  assert.ok(scriptCtx.contextXml.includes('Bí quyết giữ chân 3 giây đầu'));
  assert.ok(scriptCtx.contextXml.includes('Đừng bao giờ mở đầu video bằng câu chào hỏi!'));

  const analyticsCtx = buildAgentContextXml({
    agentId: 'analytics',
    channel,
    platformProfile: presets[0],
    approvedOutputs: [],
    winningItems: [winItem],
    metricEntries: [metricEntry]
  });

  assert.ok(analyticsCtx.contextXml.includes('Tuần 1 Tháng 4'));
  assert.ok(analyticsCtx.contextXml.includes('45000'));
});

test('PipelineView processing state: computeAgentProcessingProgress advances stages and returns skeleton fields', () => {
  const p0 = computeAgentProcessingProgress('research', 0);
  assert.equal(p0.percent, 15);
  assert.equal(p0.activeStageIndex, 0);
  assert.equal(p0.formattedElapsed, '00:00');
  assert.equal(p0.stages[0].status, 'active');
  assert.equal(p0.stages[1].status, 'pending');
  assert.equal(p0.expectedCoreFields.length, 3);
  assert.equal(p0.expectedPlatformFields.length, 2);

  const p4 = computeAgentProcessingProgress('research', 4);
  assert.equal(p4.percent, 36);
  assert.equal(p4.activeStageIndex, 1);
  assert.equal(p4.formattedElapsed, '00:04');
  assert.equal(p4.stages[0].status, 'completed');
  assert.equal(p4.stages[1].status, 'active');

  const p12 = computeAgentProcessingProgress('strategy', 12);
  assert.equal(p12.percent, 76);
  assert.equal(p12.activeStageIndex, 2);
  assert.equal(p12.expectedCoreFields.length, 6);
  assert.equal(p12.expectedPlatformFields.length, 3);

  const p25 = computeAgentProcessingProgress('planner', 25);
  assert.equal(p25.percent, 94);
  assert.equal(p25.activeStageIndex, 3);
  assert.equal(p25.formattedElapsed, '00:25');
  assert.equal(p25.stages[2].status, 'completed');
  assert.equal(p25.stages[3].status, 'active');
});

test('Firestore exponential backoff: retries Missing or insufficient permissions up to 3 attempts and skips non-permission errors', async () => {
  assert.equal(isPermissionError(new Error('FirebaseError: Missing or insufficient permissions.')), true);
  assert.equal(isPermissionError({ code: 'permission-denied', message: 'Denied' }), true);
  assert.equal(isPermissionError(new Error('Network timeout')), false);

  // Case 1: Transient permission error succeeds on attempt 3
  let attempts1 = 0;
  const delays1: number[] = [];
  const result1 = await executeWithPermissionBackoff(
    async () => {
      attempts1++;
      if (attempts1 < 3) {
        throw new Error('FirebaseError: Missing or insufficient permissions.');
      }
      return 'ok';
    },
    {
      maxAttempts: 3,
      baseDelayMs: 400,
      sleepFn: async (ms) => {
        delays1.push(ms);
      }
    }
  );
  assert.equal(result1, 'ok');
  assert.equal(attempts1, 3);
  assert.deepEqual(delays1, [400, 800]);

  // Case 2: Persistent permission error fails after max 3 attempts
  let attempts2 = 0;
  const delays2: number[] = [];
  await assert.rejects(
    async () => {
      await executeWithPermissionBackoff(
        async () => {
          attempts2++;
          throw new Error('Missing or insufficient permissions');
        },
        {
          maxAttempts: 3,
          baseDelayMs: 400,
          sleepFn: async (ms) => {
            delays2.push(ms);
          }
        }
      );
    },
    /Missing or insufficient permissions/
  );
  assert.equal(attempts2, 3);
  assert.deepEqual(delays2, [400, 800]);

  // Case 3: Non-permission error fails immediately on attempt 1 without retry
  let attempts3 = 0;
  const delays3: number[] = [];
  await assert.rejects(
    async () => {
      await executeWithPermissionBackoff(
        async () => {
          attempts3++;
          throw new Error('Quota exceeded.');
        },
        {
          maxAttempts: 3,
          baseDelayMs: 400,
          sleepFn: async (ms) => {
            delays3.push(ms);
          }
        }
      );
    },
    /Quota exceeded/
  );
  assert.equal(attempts3, 1);
  assert.deepEqual(delays3, []);
});

test('DiagnosticLogsView helpers: evaluateSuspiciousLogEntry detects suspicious paths/UIDs and formatDiagnosticEntryForClipboard formats debug info', () => {
  const validEntry = {
    id: 'flog_ok_1',
    timestamp: '2026-11-04T09:00:00.000Z',
    operation: 'setDoc' as const,
    path: 'users/usr_12345678/channels/ch_initial_1',
    pathUid: 'usr_12345678',
    payloadHash: '9f42b701e8d34a19_512',
    payloadOwnerId: 'usr_12345678',
    status: 'success' as const,
    authUid: 'usr_12345678',
    authEmail: 'ngoclinhthai8@gmail.com'
  };

  const validEval = evaluateSuspiciousLogEntry(validEntry);
  assert.equal(validEval.isSuspicious, false);
  assert.equal(validEval.pathSuspicious, false);
  assert.equal(validEval.uidSuspicious, false);
  assert.equal(validEval.reasons.length, 0);

  const suspiciousEntry = {
    id: 'flog_err_1',
    timestamp: '2026-11-04T09:05:00.000Z',
    operation: 'setDoc' as const,
    path: 'users/usr_12345678/channels/ch_initial_1/outputs/out_1',
    pathUid: 'usr_12345678',
    payloadHash: '8a3f92c14b70e512_648',
    payloadOwnerId: 'local',
    status: 'error' as const,
    errorMessage: 'FirebaseError: [code=permission-denied]: Missing or insufficient permissions',
    retryCount: 3,
    authUid: 'usr_12345678',
    authEmail: 'ngoclinhthai8@gmail.com'
  };

  const suspEval = evaluateSuspiciousLogEntry(suspiciousEntry);
  assert.equal(suspEval.isSuspicious, true);
  assert.equal(suspEval.uidSuspicious, true);
  assert.ok(suspEval.reasons.some((r) => r.includes('"local"')));
  assert.ok(suspEval.reasons.some((r) => r.includes('Missing or insufficient permissions')));

  const badPathEntry = {
    ...validEntry,
    id: 'flog_bad_path',
    path: 'channels/ch_initial_1',
    pathUid: null
  };
  const badPathEval = evaluateSuspiciousLogEntry(badPathEntry);
  assert.equal(badPathEval.isSuspicious, true);
  assert.equal(badPathEval.pathSuspicious, true);

  const clipboardText = formatDiagnosticEntryForClipboard(suspiciousEntry, suspEval.reasons);
  assert.ok(clipboardText.includes('Document Path: users/usr_12345678/channels/ch_initial_1/outputs/out_1'));
  assert.ok(clipboardText.includes('Error Message: FirebaseError: [code=permission-denied]: Missing or insufficient permissions'));
  assert.ok(clipboardText.includes('Status: error (Retries: 3)'));
  assert.ok(clipboardText.includes('Payload ownerId: local'));
  assert.ok(clipboardText.includes('Suspicious Indicators:'));
});

test('UID Context Guard: resolveEffectiveFirestoreUid prioritizes firebaseUser.uid over stale local/mismatched UID', () => {
  assert.equal(isValidFirestoreUid('local'), false);
  assert.equal(isValidFirestoreUid(''), false);
  assert.equal(isValidFirestoreUid(null), false);
  assert.equal(isValidFirestoreUid('undefined'), false);
  assert.equal(isValidFirestoreUid('usr_firebase_999'), true);

  // When transitioning from 'local' to authenticated state, currentAuthUid overrides 'local'
  assert.equal(
    resolveEffectiveFirestoreUid('local', 'usr_firebase_999'),
    'usr_firebase_999'
  );

  // Overrides stale passedUid if currentAuthUid is available
  assert.equal(
    resolveEffectiveFirestoreUid('usr_old_stale', 'usr_firebase_999'),
    'usr_firebase_999'
  );

  // Uses passedUid if currentAuthUid is momentarily null during callback but passedUid is a valid Firebase UID
  assert.equal(
    resolveEffectiveFirestoreUid('usr_firebase_999', null),
    'usr_firebase_999'
  );

  // Rejects 'local' when unauthenticated so Firestore is never called with users/local/...
  assert.throws(
    () => resolveEffectiveFirestoreUid('local', null),
    /UID không hợp lệ hoặc đang ở trạng thái 'local'/
  );
});

test('Workspace Transition: reconcileWorkspaceForAuthenticatedUser rewrites local ownerId across all 7 collections', () => {
  const authUid = 'usr_authenticated_abc123';
  const presets = getPresetPlatformProfiles(authUid);
  const nowIso = '2026-11-04T09:00:00.000Z';

  const localCh: Channel = {
    id: 'ch_local_1',
    ownerId: 'local',
    name: 'Kênh Tạo Ở Local',
    platformId: 'facebook',
    channelType: 'Trang cá nhân',
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const localOut: AgentOutput = {
    id: 'out_local_1',
    ownerId: 'local',
    channelId: 'ch_local_1',
    agentId: 'research',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    result: {
      core: { niche_summary: 'Local research' },
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: nowIso,
    approvedAt: nowIso
  };

  const localItem: CalendarItem = {
    id: 'item_local_1',
    ownerId: 'local',
    channelId: 'ch_local_1',
    day: 1,
    topic: 'Chủ đề local ngày 1',
    formatId: 'reels',
    goal: 'tiếp cận',
    pillar: 'Giáo dục',
    origin: 'planner',
    status: 'idea',
    publishedAt: null,
    publishedUrl: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const localWin: WinningItem = {
    id: 'win_local_1',
    ownerId: 'local',
    channelId: 'ch_local_1',
    sourceItemId: 'item_local_1',
    hook: 'Hook local thắng',
    summary: 'Tóm tắt',
    whyItWorked: 'Lý do',
    metricsNote: '100k views',
    createdAt: nowIso
  };

  const localMetric: MetricEntry = {
    id: 'met_local_1',
    ownerId: 'local',
    channelId: 'ch_local_1',
    date: '2026-11-04',
    period: 'Tuần 1',
    values: { views: 1000 },
    notes: 'Ghi chú local',
    createdAt: nowIso
  };

  const { workspace, toPersist } = reconcileWorkspaceForAuthenticatedUser({
    authUid,
    remoteWs: {
      platformProfiles: [],
      channels: [],
      outputs: [],
      items: [],
      winning: [],
      metrics: [],
      agentConfigs: []
    },
    localWs: {
      platformProfiles: presets.map((p) => ({ ...p, ownerId: 'local' })),
      channels: [localCh],
      outputs: [localOut],
      items: [localItem],
      winning: [localWin],
      metrics: [localMetric],
      agentConfigs: [
        {
          id: 'research',
          ownerId: 'local',
          systemInstruction: 'Custom instruction',
          model: 'MODEL_PRO',
          temperature: 0.4,
          search: true,
          updatedAt: nowIso
        }
      ]
    },
    presetPlatformProfiles: presets,
    initialChannelsFallback: []
  });

  // Every single entity in workspace and toPersist must have ownerId === authUid (no 'local' left)
  assert.ok(workspace.platformProfiles.every((p) => p.ownerId === authUid));
  assert.ok(workspace.channels.every((c) => c.ownerId === authUid));
  assert.ok(workspace.outputs.every((o) => o.ownerId === authUid));
  assert.ok(workspace.items.every((i) => i.ownerId === authUid));
  assert.ok(workspace.winning.every((w) => w.ownerId === authUid));
  assert.ok(workspace.metrics.every((m) => m.ownerId === authUid));
  assert.ok(workspace.agentConfigs.every((a) => a.ownerId === authUid));

  assert.equal(toPersist.channels.length, 1);
  assert.equal(toPersist.channels[0].ownerId, authUid);
  assert.equal(toPersist.outputs.length, 1);
  assert.equal(toPersist.outputs[0].ownerId, authUid);
  assert.equal(toPersist.items.length, 1);
  assert.equal(toPersist.items[0].ownerId, authUid);
  assert.equal(toPersist.winning.length, 1);
  assert.equal(toPersist.winning[0].ownerId, authUid);
  assert.equal(toPersist.metrics.length, 1);
  assert.equal(toPersist.metrics[0].ownerId, authUid);
  assert.equal(toPersist.agentConfigs.length, 1);
  assert.equal(toPersist.agentConfigs[0].ownerId, authUid);
});

test('Header Channel Search: filterChannelsBySearchQuery filters active channels by name, platform, channelType, and Vietnamese diacritics', () => {
  const presets = getPresetPlatformProfiles('u1');
  const nowIso = '2026-11-04T09:00:00.000Z';

  const chFb: Channel = {
    id: 'ch_fb',
    ownerId: 'u1',
    name: 'Kênh Nội dung Chính',
    platformId: 'facebook',
    channelType: 'Fanpage',
    status: 'active',
    profile: { ...createDefaultChannelProfile(), niche: 'Tài chính cá nhân' },
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const chTikTok: Channel = {
    id: 'ch_tiktok',
    ownerId: 'u1',
    name: 'Đánh Giá Công Nghệ AI',
    platformId: 'tiktok',
    channelType: 'Tài khoản Creator',
    status: 'active',
    profile: { ...createDefaultChannelProfile(), niche: 'Phần mềm & AI' },
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const chArchived: Channel = {
    id: 'ch_archived',
    ownerId: 'u1',
    name: 'Kênh Lưu Trữ Cũ',
    platformId: 'youtube',
    channelType: 'Kênh YouTube',
    status: 'archived',
    profile: createDefaultChannelProfile(),
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const allChannels = [chFb, chTikTok, chArchived];

  assert.equal(normalizeSearchTextVN('Đánh Giá Công Nghệ AI'), 'danh gia cong nghe ai');

  // Empty query returns only active channels
  const emptyRes = filterChannelsBySearchQuery(allChannels, presets, '   ');
  assert.equal(emptyRes.length, 2);
  assert.deepEqual(emptyRes.map((c) => c.id), ['ch_fb', 'ch_tiktok']);

  // Accent-insensitive Vietnamese search by channel name
  const congNgheRes = filterChannelsBySearchQuery(allChannels, presets, 'cong nghe');
  assert.equal(congNgheRes.length, 1);
  assert.equal(congNgheRes[0].id, 'ch_tiktok');

  // Search by platform name
  const fbRes = filterChannelsBySearchQuery(allChannels, presets, 'Facebook');
  assert.equal(fbRes.length, 1);
  assert.equal(fbRes[0].id, 'ch_fb');

  // Search by channelType (both exact and accent-insensitive Vietnamese)
  const fanpageRes = filterChannelsBySearchQuery(allChannels, presets, 'Fanpage');
  assert.equal(fanpageRes.length, 1);
  assert.equal(fanpageRes[0].id, 'ch_fb');

  const creatorTypeRes = filterChannelsBySearchQuery(allChannels, presets, 'tai khoan creator');
  assert.equal(creatorTypeRes.length, 1);
  assert.equal(creatorTypeRes[0].id, 'ch_tiktok');

  // Multi-word combined search across platform name + channel type or display name
  const combinedPlatTypeRes = filterChannelsBySearchQuery(allChannels, presets, 'Facebook Fanpage');
  assert.equal(combinedPlatTypeRes.length, 1);
  assert.equal(combinedPlatTypeRes[0].id, 'ch_fb');

  const combinedPlatNameRes = filterChannelsBySearchQuery(allChannels, presets, 'tiktok cong nghe');
  assert.equal(combinedPlatNameRes.length, 1);
  assert.equal(combinedPlatNameRes[0].id, 'ch_tiktok');

  // Explicit filterOptions for platformId and channelType
  const filterByPlatOnly = filterChannelsBySearchQuery(allChannels, presets, '', false, {
    platformId: 'tiktok'
  });
  assert.equal(filterByPlatOnly.length, 1);
  assert.equal(filterByPlatOnly[0].id, 'ch_tiktok');

  const filterByTypeOnly = filterChannelsBySearchQuery(allChannels, presets, '', false, {
    channelType: 'Fanpage'
  });
  assert.equal(filterByTypeOnly.length, 1);
  assert.equal(filterByTypeOnly[0].id, 'ch_fb');

  // Match field attribution via getChannelSearchMatchFields
  assert.deepEqual(getChannelSearchMatchFields(chFb, presets, 'Facebook Fanpage'), [
    'platform',
    'channelType'
  ]);
  assert.deepEqual(getChannelSearchMatchFields(chTikTok, presets, 'cong nghe'), ['name']);

  // Search by niche
  const nicheRes = filterChannelsBySearchQuery(allChannels, presets, 'tai chinh');
  assert.equal(nicheRes.length, 1);
  assert.equal(nicheRes[0].id, 'ch_fb');

  // Non-matching query returns empty list
  const noneRes = filterChannelsBySearchQuery(allChannels, presets, 'khong_ton_tai_xyz');
  assert.equal(noneRes.length, 0);
});

test('updateRecentChannelIds and resolveRecentChannels maintain top 3 most recently accessed channels in MRU order', () => {
  const presets = getPresetPlatformProfiles('user1');
  const nowIso = new Date().toISOString();
  const makeChannel = (id: string, name: string, status: 'active' | 'archived' = 'active'): Channel => ({
    id,
    ownerId: 'user1',
    name,
    platformId: presets[0].id,
    channelType: presets[0].channelTypes[0],
    status,
    profile: createDefaultChannelProfile(),
    createdAt: nowIso,
    updatedAt: nowIso
  });

  const ch1 = makeChannel('ch_1', 'Kênh 1');
  const ch2 = makeChannel('ch_2', 'Kênh 2');
  const ch3 = makeChannel('ch_3', 'Kênh 3');
  const ch4 = makeChannel('ch_4', 'Kênh 4');
  const chArchived = makeChannel('ch_arch', 'Kênh Lưu Trữ', 'archived');

  let recentIds: string[] = [];
  recentIds = updateRecentChannelIds(recentIds, 'ch_1', 3);
  assert.deepEqual(recentIds, ['ch_1']);

  recentIds = updateRecentChannelIds(recentIds, 'ch_2', 3);
  recentIds = updateRecentChannelIds(recentIds, 'ch_3', 3);
  assert.deepEqual(recentIds, ['ch_3', 'ch_2', 'ch_1']);

  // Accessing ch_1 again moves it to the front without duplicates
  recentIds = updateRecentChannelIds(recentIds, 'ch_1', 3);
  assert.deepEqual(recentIds, ['ch_1', 'ch_3', 'ch_2']);

  // Accessing a 4th channel evicts the oldest (ch_2) to keep max 3
  recentIds = updateRecentChannelIds(recentIds, 'ch_4', 3);
  assert.deepEqual(recentIds, ['ch_4', 'ch_1', 'ch_3']);

  // Resolving recent channels maps IDs to active Channel objects and skips archived/missing IDs
  const withArchivedAndMissing = ['ch_arch', 'ch_missing', ...recentIds];
  const resolved = resolveRecentChannels(
    withArchivedAndMissing,
    [ch1, ch2, ch3, ch4, chArchived],
    3
  );
  assert.equal(resolved.length, 3);
  assert.deepEqual(
    resolved.map((c) => c.id),
    ['ch_4', 'ch_1', 'ch_3']
  );
});

test('isChannelSearchShortcutEvent detects Ctrl+K and Cmd+K global keyboard shortcuts accurately', () => {
  // Valid Ctrl+K and Cmd+K (both lowercase and uppercase K)
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', ctrlKey: true }), true);
  assert.equal(isChannelSearchShortcutEvent({ key: 'K', ctrlKey: true }), true);
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', metaKey: true }), true);
  assert.equal(isChannelSearchShortcutEvent({ key: 'K', metaKey: true }), true);

  // Reject plain 'k' without Ctrl/Cmd
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', ctrlKey: false, metaKey: false }), false);

  // Reject when Alt or Shift is held or event is already defaultPrevented
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', ctrlKey: true, shiftKey: true }), false);
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', metaKey: true, altKey: true }), false);
  assert.equal(isChannelSearchShortcutEvent({ key: 'k', ctrlKey: true, defaultPrevented: true }), false);

  // Reject other keys with Ctrl/Cmd
  assert.equal(isChannelSearchShortcutEvent({ key: 'p', ctrlKey: true }), false);
  assert.equal(isChannelSearchShortcutEvent({ key: 'Enter', metaKey: true }), false);
});

test('computeChannelHoverMetadata calculates total outputs, approved outputs, and latest activity timestamp', () => {
  const ch: Channel = {
    id: 'ch_hover_1',
    ownerId: 'u1',
    name: 'Kênh AI Thực Chiến',
    platformId: 'youtube',
    channelType: 'Kênh chuyên gia / giáo dục',
    status: 'active',
    profile: { ...createDefaultChannelProfile(), niche: 'Tự động hóa AI' },
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt: '2026-10-02T09:00:00.000Z'
  };

  const emptyResult = {
    core: {},
    platform: {},
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const outputs: AgentOutput[] = [
    {
      id: 'out_1',
      ownerId: 'u1',
      channelId: 'ch_hover_1',
      agentId: 'research',
      itemId: null,
      status: 'approved',
      version: 1,
      inherited: false,
      notes: '',
      result: emptyResult,
      createdAt: '2026-10-05T10:30:00.000Z',
      approvedAt: '2026-10-05T10:35:00.000Z'
    },
    {
      id: 'out_2',
      ownerId: 'u1',
      channelId: 'ch_hover_1',
      agentId: 'strategy',
      itemId: null,
      status: 'awaiting_approval',
      version: 1,
      inherited: false,
      notes: '',
      result: emptyResult,
      createdAt: '2026-10-12T15:45:00.000Z',
      approvedAt: null
    },
    {
      id: 'out_other',
      ownerId: 'u1',
      channelId: 'ch_other',
      agentId: 'research',
      itemId: null,
      status: 'approved',
      version: 1,
      inherited: false,
      notes: '',
      result: emptyResult,
      createdAt: '2026-11-01T12:00:00.000Z',
      approvedAt: '2026-11-01T12:05:00.000Z'
    }
  ];

  const meta = computeChannelHoverMetadata(ch, outputs, []);
  assert.equal(meta.channelId, 'ch_hover_1');
  assert.equal(meta.totalOutputs, 2);
  assert.equal(meta.approvedOutputs, 1);
  assert.equal(meta.calendarItemsCount, 0);
  assert.equal(meta.lastActiveIso, '2026-10-12T15:45:00.000Z');
  assert.equal(meta.nicheSummary, 'Tự động hóa AI');
  assert.ok(meta.tooltipSummaryText.includes('Tổng kết quả AI: 2 (1 đã duyệt)'));
});

test('buildChannelSearchLoadingMeta returns skeleton rows and contextual Vietnamese loading status', () => {
  const queryMeta = buildChannelSearchLoadingMeta({
    rawQuery: 'TikTok',
    platformId: 'all',
    channelType: 'all',
    totalActiveCount: 5,
    maxSkeletonRows: 3
  });
  assert.equal(queryMeta.isFiltering, true);
  assert.equal(queryMeta.statusLabel, 'Đang lọc kênh theo "TikTok"...');
  assert.equal(queryMeta.skeletonRows.length, 3);
  assert.equal(queryMeta.skeletonRows[0].id, 'channel-skeleton-1');

  const filterSelectMeta = buildChannelSearchLoadingMeta({
    rawQuery: '  ',
    platformId: 'youtube',
    channelType: 'all',
    totalActiveCount: 2,
    maxSkeletonRows: 3
  });
  assert.equal(filterSelectMeta.isFiltering, true);
  assert.equal(filterSelectMeta.statusLabel, 'Đang áp dụng bộ lọc nền tảng & loại kênh...');
  assert.equal(filterSelectMeta.skeletonRows.length, 2);
});

test('300ms channel search debounce coalesces rapid keystrokes and supports immediate flush/cancel', async () => {
  assert.equal(CHANNEL_SEARCH_DEBOUNCE_MS, 300);
  assert.equal(isChannelSearchDebouncePending('TikTok', ''), true);
  assert.equal(isChannelSearchDebouncePending('TikTok', 'tiktok'), false);

  const committed: string[] = [];
  const debouncer = createDebouncedSearchUpdater((val) => {
    committed.push(val);
  }, 60);

  debouncer.schedule('T');
  debouncer.schedule('Ti');
  debouncer.schedule('TikTok');
  assert.equal(debouncer.isPending(), true);
  assert.equal(committed.length, 0);

  await new Promise((r) => setTimeout(r, 85));
  assert.equal(debouncer.isPending(), false);
  assert.deepEqual(committed, ['TikTok']);

  // Immediate flush cancels pending timer and commits synchronously
  debouncer.schedule('YouTube');
  assert.equal(debouncer.isPending(), true);
  debouncer.flush('');
  assert.equal(debouncer.isPending(), false);
  assert.deepEqual(committed, ['TikTok', '']);
});

test('Search edge cases: immediate reset on empty string, skip when trimmed query unchanged, and immediate Enter flush', async () => {
  assert.equal(DEFAULT_SEARCH_DEBOUNCE_MS, 300);
  assert.equal(shouldTriggerTrimmedSearch('  TikTok ', 'TikTok'), false);
  assert.equal(shouldTriggerTrimmedSearch('TikTok Shop', 'TikTok'), true);

  const committed: string[] = [];
  const debouncer = createDebouncedSearchUpdater((val) => {
    committed.push(val);
  }, 80, 'TikTok');

  // 1. Typing whitespace around same query does not trigger a duplicate search
  debouncer.schedule('  TikTok   ');
  assert.equal(debouncer.isPending(), false);
  assert.equal(committed.length, 0);

  // 2. Clearing all content ('') resets results immediately without waiting for debounce
  debouncer.schedule('');
  assert.equal(debouncer.isPending(), false);
  assert.deepEqual(committed, ['']);

  // 3. Pressing Enter (flush) triggers search immediately without waiting for 300ms timer
  debouncer.schedule('Reels');
  assert.equal(debouncer.isPending(), true);
  debouncer.flush('Reels');
  assert.equal(debouncer.isPending(), false);
  assert.deepEqual(committed, ['', 'Reels']);
});

test('searchAndPaginateOptions: paginates 20 items per page, filters by keyword, and resolves selectedOption even when outside current results', () => {
  assert.equal(DEFAULT_AUTOCOMPLETE_PAGE_LIMIT, 20);
  const nowIso = '2026-11-04T10:00:00.000Z';
  const items: CalendarItem[] = Array.from({ length: 30 }, (_, idx) => {
    const day = idx + 1;
    return {
      id: `item_day_${day}`,
      ownerId: 'u1',
      channelId: 'ch_1',
      day,
      topic: day === 25 ? 'Chiến lược tối ưu chuyển đổi đặc biệt' : `Chủ đề nội dung ngày ${day}`,
      formatId: 'reels',
      goal: day % 2 === 0 ? 'giữ chân' : 'tiếp cận',
      pillar: 'Giáo dục thực chiến',
      origin: 'planner',
      status: 'idea',
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
  });

  const allOptions = buildCalendarItemSearchOptions(items, 'ch_1');
  assert.equal(allOptions.length, 30);

  // Page 1 returns first 20 items and hasMore=true; selectedOption for day 25 (on page 2) is still resolved!
  const page1 = searchAndPaginateOptions({
    allOptions,
    query: '',
    page: 1,
    limit: 20,
    selectedValue: 'item_day_25'
  });
  assert.equal(page1.items.length, 20);
  assert.equal(page1.total, 30);
  assert.equal(page1.hasMore, true);
  assert.ok(page1.selectedOption);
  assert.equal(page1.selectedOption?.value, 'item_day_25');
  assert.equal(page1.selectedOption?.label, 'Ngày 25: Chiến lược tối ưu chuyển đổi đặc biệt');

  // Page 2 returns remaining 10 items and hasMore=false
  const page2 = searchAndPaginateOptions({
    allOptions,
    query: '',
    page: 2,
    limit: 20,
    selectedValue: 'item_day_25'
  });
  assert.equal(page2.items.length, 10);
  assert.equal(page2.hasMore, false);

  // Keyword search (accent-insensitive) filters down to matching item, while keeping selectedOption for another item intact
  const filtered = searchAndPaginateOptions({
    allOptions,
    query: 'chuyen doi dac biet',
    page: 1,
    limit: 20,
    selectedValue: 'item_day_2'
  });
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].value, 'item_day_25');
  assert.equal(filtered.selectedOption?.value, 'item_day_2');
  assert.equal(filtered.selectedOption?.label, 'Ngày 2: Chủ đề nội dung ngày 2');
});

test('createLatestRequestGuard aborts previous in-flight request when a new query starts (race condition protection)', () => {
  const guard = createLatestRequestGuard();
  const req1 = guard.nextRequest();
  assert.equal(guard.isLatest(req1.requestId), true);
  assert.equal(req1.signal.aborted, false);

  const req2 = guard.nextRequest();
  // req1 must be aborted and no longer latest
  assert.equal(req1.signal.aborted, true);
  assert.equal(guard.isLatest(req1.requestId), false);
  assert.equal(guard.isLatest(req2.requestId), true);

  guard.abortCurrent();
  assert.equal(req2.signal.aborted, true);
  assert.equal(guard.isLatest(req2.requestId), false);
});

test('computeAutocompleteKeyNavigation handles ArrowDown, ArrowUp, Enter, and Escape', () => {
  const downOpen = computeAutocompleteKeyNavigation({
    key: 'ArrowDown',
    isOpen: true,
    activeIndex: 0,
    itemCount: 3
  });
  assert.equal(downOpen.action, 'navigate');
  assert.equal(downOpen.nextActiveIndex, 1);

  const upWrap = computeAutocompleteKeyNavigation({
    key: 'ArrowUp',
    isOpen: true,
    activeIndex: 0,
    itemCount: 3
  });
  assert.equal(upWrap.action, 'navigate');
  assert.equal(upWrap.nextActiveIndex, 2);

  const enterSelect = computeAutocompleteKeyNavigation({
    key: 'Enter',
    isOpen: true,
    activeIndex: 1,
    itemCount: 3
  });
  assert.equal(enterSelect.action, 'select_active');

  const enterSearch = computeAutocompleteKeyNavigation({
    key: 'Enter',
    isOpen: true,
    activeIndex: -1,
    itemCount: 3
  });
  assert.equal(enterSearch.action, 'trigger_immediate_search');

  const escClose = computeAutocompleteKeyNavigation({
    key: 'Escape',
    isOpen: true,
    activeIndex: 1,
    itemCount: 3
  });
  assert.equal(escClose.action, 'close');
  assert.equal(escClose.nextIsOpen, false);
  assert.equal(escClose.nextActiveIndex, -1);
});

test('O1: Context projection strips empty fields & upstream metadata, caps winning_library at 3, orders tags deterministically, and produces byte-stable prefix across 2 items', () => {
  setBaselineMeasurementMode(false);
  const presets = getPresetPlatformProfiles('u1');
  const plat = {
    ...presets[0],
    hookGuidelines: 'Hook 3 giây đầu trực diện',
    ctaMechanisms: 'Bình luận từ khóa nhận tài liệu',
    restrictions: 'Không dẫn link ngoài trong mô tả',
    monetization: 'Quỹ sáng tạo & Affiliate',
    sources: [{ title: 'Meta Official', url: 'https://facebook.com/policies' }]
  };

  const ch: Channel = {
    id: 'ch_o1',
    ownerId: 'u1',
    name: 'Kênh Tự Động Hóa',
    platformId: plat.id,
    channelType: plat.channelTypes[0],
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Tự động hóa quy trình văn phòng',
      audience: 'Nhân sự văn phòng 24-35 tuổi',
      goals90d: 'Đạt 20.000 người theo dõi',
      competitors: [], // empty array must be stripped
      monetization: '' // empty field must be stripped
    },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z'
  };

  const approvedStrategy: AgentOutput = {
    id: 'out_strat_1',
    ownerId: 'u1',
    channelId: ch.id,
    agentId: 'strategy',
    itemId: null,
    version: 3,
    status: 'approved',
    inherited: false,
    notes: '',
    result: {
      core: {
        positioning: 'Chuyên gia thực chiến giải quyết việc văn phòng trong 5 phút',
        tone_guide: 'Gãy gọn, thực tế, dễ áp dụng',
        audience_persona: 'Người đi làm bận rộn',
        pillars: [
          { name: 'Mẹo Excel & Sheets', ratio: 50, description: 'Tự động hóa bảng tính' },
          { name: 'Quy trình không code', ratio: 50, description: 'Kết nối ứng dụng' }
        ]
      },
      platform: {
        format_mix: [{ format_id: 'reels_60s', ratio: 100 }],
        roadmap: [{ phase: 'Tháng 1', goal: 'Xây nền tảng', kpis: ['10k reach'] }],
        publish_schedule: '19:30 hàng ngày'
      },
      assumptions: ['Giả định upstream KHÔNG được gửi đi'],
      verify_next: ['Kiểm chứng upstream KHÔNG được gửi đi'],
      sources: [{ title: 'Nguồn upstream KHÔNG được gửi đi', url: 'https://example.com' }]
    },
    createdAt: '2026-11-01T01:00:00.000Z',
    approvedAt: '2026-11-01T01:05:00.000Z'
  };

  const fiveWins: WinningItem[] = Array.from({ length: 5 }, (_, idx) => ({
    id: `win_${idx + 1}`,
    ownerId: 'u1',
    channelId: ch.id,
    sourceItemId: null,
    hook: `Hook thắng số ${idx + 1}`,
    summary: `Tóm tắt mẫu thắng ${idx + 1}`,
    whyItWorked: `Lý do thắng ${idx + 1}`,
    metricsNote: `Retention 7${idx}%`,
    createdAt: `2026-11-0${idx + 1}T00:00:00.000Z`
  }));

  const item1: CalendarItem = {
    id: 'item_day_1',
    ownerId: 'u1',
    channelId: ch.id,
    day: 1,
    topic: 'Tự động tổng hợp báo cáo tuần bằng hàm QUERY',
    formatId: plat.formats[0].id,
    goal: 'tiếp cận',
    pillar: 'Mẹo Excel & Sheets',
    origin: 'planner',
    status: 'idea',
    publishedAt: null,
    publishedUrl: null,
    createdAt: '2026-11-02T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z'
  };

  const item2: CalendarItem = {
    ...item1,
    id: 'item_day_2',
    day: 2,
    topic: 'Gửi email nhắc việc tự động từ Google Sheets',
    pillar: 'Quy trình không code'
  };

  const script1 = buildAgentContextXml({
    agentId: 'script',
    channel: ch,
    platformProfile: plat,
    approvedOutputs: [approvedStrategy],
    itemId: item1.id,
    calendarItem: item1,
    winningItems: fiveWins,
    notes: 'Nhấn mạnh thao tác trên màn hình'
  });

  const script2 = buildAgentContextXml({
    agentId: 'script',
    channel: ch,
    platformProfile: plat,
    approvedOutputs: [approvedStrategy],
    itemId: item2.id,
    calendarItem: item2,
    winningItems: fiveWins,
    notes: 'Ví dụ thực tế cho phòng nhân sự'
  });

  // 1. Fixed tag order: <platform_profile> -> <channel_profile> -> <approved_context> -> <task>
  const idxPlat = script1.contextXml.indexOf('<platform_profile>');
  const idxChan = script1.contextXml.indexOf('<channel_profile>');
  const idxApproved = script1.contextXml.indexOf('<approved_context>');
  const idxTask = script1.contextXml.indexOf('<task>');
  assert.ok(idxPlat >= 0 && idxChan > idxPlat && idxApproved > idxChan && idxTask > idxApproved);

  // 2. Prefix before <task> across item 1 and item 2 is 100% byte-identical!
  assert.equal(script1.canonicalPrefix, script2.canonicalPrefix);
  const prefixBeforeTask1 = script1.contextXml.slice(0, idxTask);
  const prefixBeforeTask2 = script2.contextXml.slice(0, script2.contextXml.indexOf('<task>'));
  assert.equal(prefixBeforeTask1, prefixBeforeTask2);

  // 3. No empty fields, no upstream assumptions/verify_next/sources/version
  assert.ok(!script1.contextXml.includes('competitors'));
  assert.ok(!script1.contextXml.includes('Giả định upstream KHÔNG được gửi đi'));
  assert.ok(!script1.contextXml.includes('Kiểm chứng upstream KHÔNG được gửi đi'));
  assert.ok(!script1.contextXml.includes('Nguồn upstream KHÔNG được gửi đi'));
  assert.ok(!script1.contextXml.includes('"version":3'));

  // 4. winning_library capped at 3 items (newest 3: win_5, win_4, win_3; win_1 and win_2 excluded)
  assert.ok(script1.contextXml.includes('Hook thắng số 5'));
  assert.ok(script1.contextXml.includes('Hook thắng số 4'));
  assert.ok(script1.contextXml.includes('Hook thắng số 3'));
  assert.ok(!script1.contextXml.includes('Hook thắng số 1'));
  assert.ok(!script1.contextXml.includes('Hook thắng số 2'));

  // 5. Item pillar & format resolved inside <task>
  const taskSlice = script1.contextXml.slice(idxTask);
  assert.ok(taskSlice.includes('Tự động hóa bảng tính'));
  assert.ok(taskSlice.includes(plat.formats[0].name));
});

test('O4, O5, O8, O9, O11: InputHash determinism, truncated JSON detection & local repair, model thinking routing, QA deep search suggestion, and 7-day stats with 0% cache & empty pricing', () => {
  // O4: Identical inputs produce identical inputHash; changing notes changes inputHash
  const h1 = computeAgentInputHash({
    agentId: 'qa',
    model: 'MODEL_PRO',
    thinkingLevel: 'high',
    temperature: 0.4,
    systemInstructionVersion: 'v2',
    canonicalContext: '<platform_profile>{}</platform_profile>',
    notes: '   Kiểm duyệt kỹ   '
  });
  const h2 = computeAgentInputHash({
    agentId: 'qa',
    model: 'MODEL_PRO',
    thinkingLevel: 'high',
    temperature: 0.4,
    systemInstructionVersion: 'v2',
    canonicalContext: '<platform_profile>{}</platform_profile>',
    notes: 'Kiểm duyệt kỹ'
  });
  const h3 = computeAgentInputHash({
    agentId: 'qa',
    model: 'MODEL_PRO',
    thinkingLevel: 'high',
    temperature: 0.4,
    systemInstructionVersion: 'v2',
    canonicalContext: '<platform_profile>{}</platform_profile>',
    notes: 'Ghi chú khác'
  });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);

  // O5 & Mục 5: Truncated JSON detection and local JSON repair
  assert.equal(isLikelyTruncatedJson('{"core":{"niche_summary":"Đang viết dở', 'STOP'), true);
  assert.equal(isLikelyTruncatedJson('{"core":{}}', 'MAX_TOKENS'), true);

  const malformedWithTrailingComma =
    'Lời dẫn của mô hình:\n```json\n{"core":{"niche_summary":"Tốt","audience_pain_points":["A",],"content_angles":[]},"platform":{"competitors":[],"format_trends":[]},"assumptions":[],"verify_next":[],"sources":[],}\n```\nKết thúc.';
  const repaired = repairMalformedAgentJson(malformedWithTrailingComma);
  const validated = parseAndValidateAgentJson(repaired, 'research');
  assert.equal(validated.valid, true);

  // O8: Model thinking parameter routing (level vs budget vs none) & step lowering
  const gemini3Param = resolveThinkingParameterForModel('gemini-3.8-flash', 'low');
  assert.equal(gemini3Param.thinkingParamLabel, 'thinkingLevel=LOW');
  assert.deepEqual(gemini3Param.thinkingConfig, { thinkingLevel: 'LOW' });

  const geminiBudgetParam = resolveThinkingParameterForModel('gemini-flash-lite-latest', 'medium');
  assert.equal(geminiBudgetParam.thinkingParamLabel, 'thinkingBudget=1536');
  assert.deepEqual(geminiBudgetParam.thinkingConfig, { thinkingBudget: 1536 });

  assert.equal(lowerThinkingTierByOneStep('high'), 'medium');
  assert.equal(lowerThinkingTierByOneStep('medium'), 'low');
  assert.equal(lowerThinkingTierByOneStep('low'), 'minimal');

  // O9: QA default search=false; shouldSuggestQaDeepSearch triggers when policy < 7, info issue, or first QA
  assert.equal(DEFAULT_AGENTS_CONFIG.qa.search, false);
  const firstQaCheck = shouldSuggestQaDeepSearch(undefined, [], 'item_1');
  assert.equal(firstQaCheck.suggest, true);

  const lowPolicyResult = {
    core: { scores: { hook: 8, clarity: 8, retention: 8, policy: 6 }, issues: [] },
    platform: { pass: false, required_fixes: [], agent_to_redo: 'script' },
    assumptions: [],
    verify_next: [],
    sources: []
  };
  const existingQaOutput: AgentOutput = {
    id: 'out_qa_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'qa',
    itemId: 'item_1',
    version: 1,
    status: 'awaiting_approval',
    inherited: false,
    notes: '',
    result: lowPolicyResult,
    createdAt: '2026-11-05T00:00:00.000Z',
    approvedAt: null
  };
  const lowPolicyCheck = shouldSuggestQaDeepSearch(lowPolicyResult, [existingQaOutput], 'item_1');
  assert.equal(lowPolicyCheck.suggest, true);
  assert.ok(lowPolicyCheck.reason?.includes('Điểm tuân thủ chính sách'));

  // O11: 7-day stats with cachedTokens=0 reports "0% (chưa trúng cache)" and empty pricing reports "Chưa nhập giá"
  const sampleRecords: UsageCallRecord[] = [
    {
      id: 'rec_1',
      date: '2026-11-05',
      timestamp: '2026-11-05T01:00:00.000Z',
      uid: 'u1',
      agentId: 'research',
      model: 'gemini-3-flash-preview',
      thinkingParamUsed: 'level:MEDIUM',
      promptTokens: 1200,
      outputTokens: 650,
      thoughtsTokens: 200,
      cachedTokens: 0,
      searchQueryCount: 2,
      latencyMs: 1450,
      attempts: 1,
      finishReason: 'STOP',
      resultStatus: 'ok'
    }
  ];
  const stats = computeSevenDayAgentStats(
    sampleRecords,
    undefined,
    new Date('2026-11-06T00:00:00.000Z')
  );
  const researchRow = stats.find((s) => s.agentId === 'research')!;
  assert.equal(researchRow.runs, 1);
  assert.equal(researchRow.cacheHitRatePct, 0);
  assert.equal(researchRow.cacheHitLabel, '0% (chưa trúng cache)');
  assert.equal(researchRow.estimatedCostUsd, null);
  assert.equal(researchRow.estimatedCostLabel, 'Chưa nhập giá');
});

test('F2, F3, F4, F5, F7, F8, F13: Firestore metrics (Pacific Time, fromCache exclusion, 70%/90% budget), read-time staleness with 0 writes, state/pipeline summary, dirty check, and Vietnamese error recovery', () => {
  // 1. Pacific Time date key formatting & fromCache=true exclusion (Mục 2 & F13)
  const ptDate = getPacificDateId(new Date('2026-11-05T08:30:00.000Z'));
  assert.match(ptDate, /^\d{4}-\d{2}-\d{2}$/);

  resetFirestoreSessionMetrics({ resetDaily: true });
  recordFirestoreRead(1, { fromCache: false, operationLabel: '3. Mở Pipeline' });
  recordFirestoreRead(5, { fromCache: true, operationLabel: '3. Mở Pipeline' }); // fromCache=true -> must NOT add to reads, only cacheHits!
  recordFirestoreRealtimeUpdate(2, { fromCache: true, operationLabel: '3. Mở Pipeline' }); // fromCache=true -> must NOT add to realtimeUpdates!
  recordFirestoreRealtimeUpdate(1, { fromCache: false, operationLabel: '3. Mở Pipeline' });
  recordFirestoreWrite(2, { operationLabel: '5. Chạy & duyệt Research' });
  registerActiveFirestoreListener('listener_1', 'users/u1/channels/ch_1/state/pipeline');

  const snap = getFirestoreMetricsSnapshot();
  assert.equal(snap.sessionReads, 2); // 1 direct read + 1 non-cache realtime update
  assert.equal(snap.sessionCacheHits, 7); // 5 + 2 fromCache
  assert.equal(snap.sessionRealtimeUpdates, 1);
  assert.equal(snap.sessionWrites, 2);
  assert.equal(snap.activeListenersCount, 1);
  const pipelineOp = snap.byOperation.find((op) => op.label === '3. Mở Pipeline');
  assert.ok(pipelineOp);
  assert.equal(pipelineOp?.reads, 2);
  assert.equal(pipelineOp?.cacheHits, 7);
  unregisterActiveFirestoreListener('listener_1');

  // Budget 70% warning and 90% auto-save pause (F13)
  const warnSnap = simulateFirestoreBudgetUsageForTest({ dailyReads: 36_000, dailyWrites: 1_000 });
  assert.equal(warnSnap.isWarning70Pct, true);
  assert.equal(warnSnap.isCritical90Pct, false);
  assert.equal(warnSnap.isAutoSavePaused, false);

  const critSnap = simulateFirestoreBudgetUsageForTest({ dailyReads: 46_000, dailyWrites: 1_000 });
  assert.equal(critSnap.isWarning70Pct, true);
  assert.equal(critSnap.isCritical90Pct, true);
  assert.equal(critSnap.isAutoSavePaused, true);
  resetFirestoreSessionMetrics({ resetDaily: true });

  // 2. Read-time staleness via basedOn & platformIdAtCreation with 0 downstream writes (Mục 3.2 & F5)
  const emptyRes = {
    core: { summary: 'ok' },
    platform: {},
    assumptions: [],
    verify_next: [],
    sources: []
  };
  const researchV1: AgentOutput = {
    id: 'out_res_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'research',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    basedOn: {},
    platformIdAtCreation: 'facebook',
    result: emptyRes,
    createdAt: '2026-11-05T01:00:00.000Z',
    approvedAt: '2026-11-05T01:01:00.000Z'
  };

  const basedOnForStrategy = computeOutputBasedOnVersions('strategy', null, [researchV1]);
  assert.deepEqual(basedOnForStrategy, { research: 1 });

  const strategyV1: AgentOutput = {
    id: 'out_strat_1',
    ownerId: 'u1',
    channelId: 'ch_1',
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    basedOn: basedOnForStrategy,
    platformIdAtCreation: 'facebook',
    result: emptyRes,
    createdAt: '2026-11-05T01:05:00.000Z',
    approvedAt: '2026-11-05T01:06:00.000Z'
  };

  // While Research is still v1 and platform is 'facebook', Strategy is 'approved'
  assert.equal(computeEffectiveOutputStatus(strategyV1, [researchV1, strategyV1], 'facebook'), 'approved');

  // When Research is re-approved as v2 (0 writes to Strategy document!), Strategy becomes 'stale' at read time!
  const researchV2: AgentOutput = {
    ...researchV1,
    id: 'out_res_2',
    version: 2,
    createdAt: '2026-11-05T02:00:00.000Z',
    approvedAt: '2026-11-05T02:01:00.000Z'
  };
  assert.equal(
    computeEffectiveOutputStatus(strategyV1, [researchV1, researchV2, strategyV1], 'facebook'),
    'stale'
  );

  // When channel platform changes from 'facebook' to 'tiktok' (0 writes to outputs!), outputs become 'stale' at read time!
  assert.equal(
    computeEffectiveOutputStatus(researchV2, [researchV2], 'tiktok'),
    'stale'
  );

  const hydrated = applyReadTimeStalenessToOutputs([researchV2, strategyV1], 'facebook');
  assert.equal(hydrated.find((o) => o.id === 'out_res_2')?.status, 'approved');
  assert.equal(hydrated.find((o) => o.id === 'out_strat_1')?.status, 'stale');

  // 3. Pipeline state summary document (state/pipeline) round-trip (Mục 3.1 & F3/F4)
  const summaryDoc = buildPipelineStateSummary({
    ownerId: 'u1',
    channelId: 'ch_1',
    platformId: 'facebook',
    outputs: [researchV2, strategyV1]
  });
  const extractedOutputs = extractOutputsFromPipelineStateSummary(summaryDoc, 'facebook');
  assert.equal(extractedOutputs.length, 2);
  assert.equal(extractedOutputs.find((o) => o.agentId === 'research')?.version, 2);
  assert.equal(extractedOutputs.find((o) => o.agentId === 'strategy')?.status, 'stale');

  // 4. Dirty check on Channel save returns null when unchanged -> 0 writes (Mục 3.4 & F7)
  const chA: Channel = {
    id: 'ch_1',
    ownerId: 'u1',
    name: 'Kênh A',
    platformId: 'facebook',
    channelType: 'Fanpage',
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: '2026-11-05T00:00:00.000Z',
    updatedAt: '2026-11-05T00:00:00.000Z'
  };
  const chAClone: Channel = {
    ...chA,
    profile: { ...chA.profile },
    updatedAt: '2026-11-05T03:00:00.000Z' // different timestamp alone must not count as dirty
  };
  assert.equal(computeChangedChannelFields(chA, chAClone), null);

  const chAModified: Channel = {
    ...chA,
    name: 'Kênh A Đổi Tên'
  };
  const diff = computeChangedChannelFields(chA, chAModified);
  assert.ok(diff);
  assert.equal(diff?.name, 'Kênh A Đổi Tên');
  assert.equal('profile' in (diff || {}), false);

  // 5. Vietnamese error translation & Local Unsaved Outputs Recovery Buffer (Mục 4 & F8)
  const permTranslation = translateFirestoreErrorToVietnamese({
    code: 'permission-denied',
    message: 'Missing or insufficient permissions.'
  });
  assert.ok(permTranslation.includes('permission-denied'));
  assert.ok(permTranslation.includes('Từ chối quyền truy cập Firestore'));

  clearUnsavedOutputsBuffer();
  enqueueUnsavedAgentOutput(researchV2, 'Quota exceeded');
  removeUnsavedAgentOutput(researchV2.id);
  assert.equal(getUnsavedOutputsBuffer().length, 0);
});

test('Calendar list: extractCalendarItemsFromPlannerOutput, deduplicateChannelCalendarItems, and state/pipeline auto-backfill', () => {
  const plannerOut: AgentOutput = {
    id: 'out_plan_v1',
    ownerId: 'u1',
    channelId: 'ch_cal_1',
    agentId: 'planner',
    itemId: null,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    platformIdAtCreation: 'youtube',
    createdAt: '2026-11-06T01:00:00.000Z',
    approvedAt: '2026-11-06T01:02:00.000Z',
    result: {
      core: {
        ideas: Array.from({ length: 30 }, (_, idx) => ({
          id: `idea_0${idx + 1}`,
          idea: `Ý tưởng gốc ngày ${idx + 1}`,
          pillar: `Trụ cột ${(idx % 3) + 1}`,
          goal: idx % 3 === 0 ? 'Tiếp cận (Reach)' : idx % 3 === 1 ? 'Retention' : 'Conversion'
        }))
      },
      platform: {
        // Giả lập platform.calendar chỉ có 25 mục với day dạng chuỗi "Ngày X" và idea_id dạng số "1".."25"
        calendar: Array.from({ length: 25 }, (_, idx) => ({
          day: `Ngày ${idx + 1}` as unknown as number,
          idea_id: String(idx + 1),
          topic: `Chủ đề lịch ngày ${idx + 1}`,
          format_id: 'YT_SHORT'
        }))
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  // 1. Trích xuất đủ 30 mục lịch dù platform.calendar chỉ có 25 mục (5 mục cuối bù từ core.ideas)
  const extracted30 = extractCalendarItemsFromPlannerOutput({
    plannerOutput: plannerOut,
    ownerId: 'u1',
    channelId: 'ch_cal_1',
    defaultFormatId: 'yt_long',
    availableFormatIds: ['yt_short', 'yt_long']
  });
  assert.equal(extracted30.length, 30);
  assert.equal(extracted30[0].id, 'item_ch_cal_1_d1');
  assert.equal(extracted30[0].day, 1);
  assert.equal(extracted30[0].formatId, 'yt_short'); // khớp không phân biệt hoa thường với availableFormatIds
  assert.equal(extracted30[0].goal, 'tiếp cận');
  assert.equal(extracted30[1].goal, 'giữ chân');
  assert.equal(extracted30[2].goal, 'chuyển đổi');
  assert.equal(extracted30[29].id, 'item_ch_cal_1_d30');
  assert.equal(extracted30[29].day, 30);
  assert.equal(extracted30[29].topic, 'Ý tưởng gốc ngày 30');

  // 2. Khử trùng lặp giữa các mục Planner ID ngẫu nhiên cũ và ID xác định mới trên cùng (channelId, day)
  const legacyIdeaDay1: CalendarItem = {
    ...extracted30[0],
    id: 'item_ch_cal_1_d1_mw04_0',
    topic: 'Bản cũ trùng lặp ngày 1',
    status: 'idea'
  };
  const legacyInProgressDay2: CalendarItem = {
    ...extracted30[1],
    id: 'item_ch_cal_1_d2_mw04_1',
    topic: 'Bản đang sản xuất ngày 2',
    status: 'in_progress'
  };
  const manualExtraDay1: CalendarItem = {
    ...extracted30[0],
    id: 'item_mw999_manual',
    topic: 'Mục thêm thủ công ngày 1',
    status: 'idea'
  };

  const dedupResult = deduplicateChannelCalendarItems([
    legacyIdeaDay1,
    legacyInProgressDay2,
    manualExtraDay1,
    ...extracted30
  ]);
  // 30 mục Planner (mỗi ngày 1 mục duy nhất) + 1 mục thủ công = 31 mục
  assert.equal(dedupResult.items.length, 31);
  // Ngày 1 giữ bản deterministic 'item_ch_cal_1_d1' và đánh dấu xóa 'item_ch_cal_1_d1_mw04_0'
  assert.ok(dedupResult.duplicateIdsToDelete.includes('item_ch_cal_1_d1_mw04_0'));
  // Ngày 2 ưu tiên giữ bản có tiến độ 'in_progress' ('item_ch_cal_1_d2_mw04_1')
  const day2Planner = dedupResult.items.find(
    (i) => i.day === 2 && i.id.startsWith('item_ch_cal_1_d')
  );
  assert.equal(day2Planner?.id, 'item_ch_cal_1_d2_mw04_1');
  assert.equal(day2Planner?.status, 'in_progress');

  // 3. Khi kênh đã duyệt Planner nhưng danh sách items truyền vào buildPipelineStateSummary rỗng -> tự động điền đủ 30 mục vào calendarSummary
  const summaryWithAutoCalendar = buildPipelineStateSummary({
    ownerId: 'u1',
    channelId: 'ch_cal_1',
    platformId: 'youtube',
    outputs: [plannerOut],
    items: []
  });
  assert.equal(summaryWithAutoCalendar.calendarCounts.total, 30);
  assert.equal(summaryWithAutoCalendar.calendarSummary?.length, 30);

  // 4. Khi tài liệu state/pipeline cũ chưa có trường calendarSummary nhưng có steps.planner -> extractItemsFromPipelineStateSummary tự động khôi phục 30 mục
  const legacySummaryWithoutCalendar = {
    ...summaryWithAutoCalendar,
    calendarSummary: undefined
  };
  const recoveredItems = extractItemsFromPipelineStateSummary(legacySummaryWithoutCalendar, 'u1');
  assert.equal(recoveredItems.length, 30);
  assert.equal(recoveredItems[0].id, 'item_ch_cal_1_d1');
  assert.equal(recoveredItems[29].id, 'item_ch_cal_1_d30');

  // 5. Khi kênh ĐÃ CÓ SẴN 30 mục lịch cũ bị lệch nội dung so với Planner Agent -> reconcileCalendarItemsWithPlannerOutput tự động cập nhật khớp 100% với Planner và bảo toàn trạng thái đang sản xuất
  const staleExisting30: CalendarItem[] = extracted30.map((it, idx) => ({
    ...it,
    topic: `Chủ đề CŨ bị lệch ngày ${idx + 1}`,
    pillar: 'Trụ cột chính',
    goal: 'tiếp cận',
    status: idx === 1 ? 'in_progress' : 'idea'
  }));
  const reconciled = reconcileCalendarItemsWithPlannerOutput({
    existingItems: staleExisting30,
    plannerOutput: plannerOut,
    ownerId: 'u1',
    channelId: 'ch_cal_1',
    defaultFormatId: 'yt_long',
    availableFormatIds: ['yt_short', 'yt_long']
  });
  assert.equal(reconciled.changed, true);
  assert.equal(reconciled.items.length, 30);
  assert.equal(reconciled.itemsToPersist.length, 30);
  assert.equal(reconciled.items[0].topic, 'Chủ đề lịch ngày 1');
  assert.equal(reconciled.items[0].pillar, 'Trụ cột 1');
  assert.equal(reconciled.items[1].topic, 'Chủ đề lịch ngày 2');
  assert.equal(reconciled.items[1].pillar, 'Trụ cột 2');
  assert.equal(reconciled.items[1].goal, 'giữ chân');
  assert.equal(reconciled.items[1].status, 'in_progress'); // Giữ nguyên trạng thái đang sản xuất

  // 6. Phân loại nhãn nguồn gốc mục lịch (Đồng bộ từ Planner / Tạo thủ công / Từ Adapter) và bảo toàn mục thủ công/adapter khi đối soát Planner
  const plannerOriginMeta = resolveCalendarItemOriginMeta(reconciled.items[0]);
  assert.equal(plannerOriginMeta.kind, 'planner');
  assert.equal(plannerOriginMeta.label, 'Đồng bộ từ Planner');

  const newManualItem: CalendarItem = {
    ...extracted30[0],
    id: 'item_manual_mw999_abcd',
    topic: 'Mục tự tạo thủ công mới',
    origin: 'manual'
  };
  const legacyManualMeta = resolveCalendarItemOriginMeta(manualExtraDay1);
  const newManualMeta = resolveCalendarItemOriginMeta(newManualItem);
  assert.equal(legacyManualMeta.kind, 'manual');
  assert.equal(legacyManualMeta.label, 'Tạo thủ công');
  assert.equal(newManualMeta.kind, 'manual');
  assert.equal(newManualMeta.label, 'Tạo thủ công');

  const adapterItem: CalendarItem = {
    ...extracted30[0],
    id: 'item_ch_cal_1_d1_adapter_0',
    topic: 'Mục chuyển đổi từ Adapter',
    origin: 'adapter'
  };
  const adapterMeta = resolveCalendarItemOriginMeta(adapterItem);
  assert.equal(adapterMeta.kind, 'adapter');
  assert.equal(adapterMeta.label, 'Từ Adapter');

  // Khi đối soát Planner trên kênh chỉ có 1 mục thủ công và 1 mục adapter, cả hai mục đó vẫn được giữ nguyên bên cạnh 30 mục Planner
  const reconciledWithManualAndAdapter = reconcileCalendarItemsWithPlannerOutput({
    existingItems: [newManualItem, adapterItem],
    plannerOutput: plannerOut,
    ownerId: 'u1',
    channelId: 'ch_cal_1',
    defaultFormatId: 'yt_long',
    availableFormatIds: ['yt_short', 'yt_long']
  });
  assert.equal(reconciledWithManualAndAdapter.items.length, 32);
  assert.ok(reconciledWithManualAndAdapter.items.some((i) => i.id === 'item_manual_mw999_abcd'));
  assert.ok(reconciledWithManualAndAdapter.items.some((i) => i.id === 'item_ch_cal_1_d1_adapter_0'));

  // 7. Kiểm tra cảnh báo trùng lặp chủ đề (duplicate_topic) hoặc quá gần thời gian xuất bản (close_publish_time)
  const conflictSample: CalendarItem[] = [
    {
      ...extracted30[0],
      id: 'item_ch_cal_1_d1',
      day: 1,
      topic: 'Cách tự động hóa quy trình làm video ngắn bằng AI',
      publishedAt: '2026-11-08T08:00:00.000Z'
    },
    {
      ...extracted30[0],
      id: 'item_manual_same_day_and_topic',
      day: 1,
      topic: 'cách tự động hóa quy trình làm video ngắn bằng AI!',
      origin: 'manual',
      publishedAt: null
    },
    {
      ...extracted30[4],
      id: 'item_ch_cal_1_d5',
      day: 5,
      topic: 'Xây dựng phễu chuyển đổi khách hàng trên TikTok',
      publishedAt: '2026-11-08T10:30:00.000Z' // Chỉ cách item_ch_cal_1_d1 2.5 giờ (< 12 giờ)
    },
    {
      ...extracted30[9],
      id: 'item_ch_cal_1_d10',
      day: 10,
      topic: 'Phân tích số liệu giữ chân khán giả tuần đầu tiên',
      publishedAt: '2026-11-12T10:30:00.000Z' // Không trùng chủ đề, cách xa thời gian xuất bản
    }
  ];

  const conflicts = detectCalendarItemConflicts(conflictSample);
  // item_ch_cal_1_d1 vừa trùng chủ đề + cùng Ngày 1 với item_manual_same_day_and_topic, vừa cách item_ch_cal_1_d5 2.5 giờ
  const c1 = conflicts.get('item_ch_cal_1_d1');
  assert.ok(c1);
  assert.equal(c1.hasDuplicateTopic, true);
  assert.equal(c1.hasClosePublishTime, true);
  assert.equal(c1.summaryLabel, 'Trùng chủ đề & Sát lịch đăng');

  const cManual = conflicts.get('item_manual_same_day_and_topic');
  assert.ok(cManual);
  assert.equal(cManual.hasDuplicateTopic, true);
  assert.equal(cManual.hasClosePublishTime, true);

  // item_ch_cal_1_d5 chỉ bị cảnh báo xuất bản quá gần (cách 2.5 giờ so với Ngày 1)
  const c5 = conflicts.get('item_ch_cal_1_d5');
  assert.ok(c5);
  assert.equal(c5.hasDuplicateTopic, false);
  assert.equal(c5.hasClosePublishTime, true);
  assert.equal(c5.summaryLabel, 'Sát lịch xuất bản');

  // item_ch_cal_1_d10 độc lập hoàn toàn -> không có cảnh báo
  assert.equal(conflicts.has('item_ch_cal_1_d10'), false);
});

test('AnalyticsView: buildGoalFulfillmentChartData computes 30-day goal fulfillment series from metricEntries', () => {
  assert.equal(parseNumericMetricValue(1250), 1250);
  assert.equal(parseNumericMetricValue('65%'), 65);
  assert.equal(parseNumericMetricValue('12,500'), 12500);
  assert.equal(parseNumericMetricValue('4.5k'), 4500);
  assert.equal(parseNumericMetricValue('4:30'), 4.5);
  assert.equal(parseNumericMetricValue('Chưa nhập'), null);

  const tiktokProfile = getPresetPlatformProfiles('u1').find((p) => p.id === 'tiktok')!;
  const entries = [
    {
      id: 'met_old_outside_30d',
      ownerId: 'u1',
      channelId: 'ch_1',
      date: '2026-09-15',
      period: 'Tháng 9',
      values: {
        views: 5000,
        completion_rate: '30%',
        avg_watch_time: 10,
        saves_shares: 50
      },
      notes: 'Bản chụp cũ ngoài 30 ngày',
      createdAt: '2026-09-15T10:00:00.000Z'
    },
    {
      id: 'met_w1',
      ownerId: 'u1',
      channelId: 'ch_1',
      date: '2026-10-20',
      period: 'Tuần 1',
      values: {
        views: '10,000',
        completion_rate: '50%',
        avg_watch_time: 15,
        saves_shares: 200
      },
      notes: 'Tuần mở đầu',
      createdAt: '2026-10-20T10:00:00.000Z'
    },
    {
      id: 'met_w2',
      ownerId: 'u1',
      channelId: 'ch_1',
      date: '2026-11-05',
      period: 'Tuần 2',
      values: {
        views: 20000,
        completion_rate: '80%',
        avg_watch_time: 30,
        saves_shares: 400
      },
      notes: 'Tuần tăng trưởng',
      createdAt: '2026-11-05T10:00:00.000Z'
    }
  ];

  const chartSummary = buildGoalFulfillmentChartData({
    metricEntries: entries,
    keyMetrics: tiktokProfile.keyMetrics,
    referenceDateStr: '2026-11-08',
    windowDays: 30
  });

  // Chỉ giữ 2 bản ghi nằm trong khung 30 ngày (2026-10-10 -> 2026-11-08), loại bỏ bản ghi tháng 9
  assert.equal(chartSummary.entriesCountInWindow, 2);
  assert.equal(chartSummary.points.length, 2);
  assert.equal(chartSummary.points[0].date, '2026-10-20');
  assert.equal(chartSummary.points[0].label, '20/10');
  assert.equal(chartSummary.points[1].date, '2026-11-05');
  assert.equal(chartSummary.points[1].label, '05/11');

  // Tuần 1: views = 10k/20k (50%), completion_rate = 50% & avg_watch_time = 15/30 (50%) -> retention = 50%, saves_shares = 200/400 (50%)
  assert.equal(chartSummary.points[0].reachPct, 50);
  assert.equal(chartSummary.points[0].retentionPct, 50);
  assert.equal(chartSummary.points[0].conversionPct, 50);
  assert.equal(chartSummary.points[0].fulfillmentPct, 50);

  // Tuần 2: views = 20k/20k (100%), completion_rate = 80% & avg_watch_time = 30/30 (100%) -> retention = 90%, saves_shares = 400/400 (100%)
  assert.equal(chartSummary.points[1].reachPct, 100);
  assert.equal(chartSummary.points[1].retentionPct, 90);
  assert.equal(chartSummary.points[1].conversionPct, 100);
  assert.equal(chartSummary.points[1].fulfillmentPct, 97);

  assert.equal(chartSummary.avgReachPct, 75);
  assert.equal(chartSummary.avgRetentionPct, 70);
  assert.equal(chartSummary.avgConversionPct, 75);
});

test('escapeCsvCell và buildCalendarItemsCsvContent: định dạng CSV chuẩn UTF-8 BOM, chống CSV injection và xuất đúng danh sách mục lịch hiện tại', () => {
  assert.equal(escapeCsvCell('Bình thường'), 'Bình thường');
  assert.equal(escapeCsvCell('Có dấu, phẩy'), '"Có dấu, phẩy"');
  assert.equal(escapeCsvCell('Có "ngoặc kép"'), '"Có ""ngoặc kép"""');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");

  const items: CalendarItem[] = [
    {
      id: 'item_ch_1_d1',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 1,
      pillar: 'Giáo dục',
      formatId: 'fmt_short_video',
      topic: 'Cách tối ưu Hook 3 giây đầu, giữ chân người xem',
      goal: 'Retention',
      status: 'published',
      origin: 'planner',
      publishedUrl: 'https://tiktok.com/@brand/video/123',
      publishedAt: '2026-11-10T09:00:00.000Z',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-10T09:00:00.000Z'
    },
    {
      id: 'item_manual_2',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 2,
      pillar: 'Chuyển đổi',
      formatId: 'fmt_carousel',
      topic: 'Case study khách hàng thực tế',
      goal: 'Conversion',
      status: 'idea',
      origin: 'manual',
      publishedUrl: null,
      publishedAt: null,
      createdAt: '2026-11-02T08:00:00.000Z',
      updatedAt: '2026-11-02T08:00:00.000Z'
    }
  ];

  const conflictMap = detectCalendarItemConflicts([
    ...items,
    {
      ...items[1],
      id: 'item_manual_dup',
      day: 5,
      topic: 'Case study khách hàng thực tế'
    }
  ]);

  const plannerDayMetaMap = new Map<number, { ideaId: string; coreIdea: string }>([
    [1, { ideaId: 'ID_01', coreIdea: 'Hook 3s giữ chân người xem' }]
  ]);

  const tiktokProfile = getPresetPlatformProfiles('u1').find((p) => p.id === 'tiktok')!;

  const csv = buildCalendarItemsCsvContent({
    items,
    channelName: 'Kênh TikTok Brand',
    platformProfile: tiktokProfile,
    plannerDayMetaMap,
    conflictMap
  });

  // Phải bắt đầu bằng UTF-8 BOM để mở trực tiếp trên Excel không lỗi tiếng Việt
  assert.equal(csv.startsWith('\uFEFF'), true);

  const lines = csv.slice(1).split('\r\n');
  // 1 dòng tiêu đề + 2 dòng dữ liệu
  assert.equal(lines.length, 3);
  assert.match(lines[0], /Ngày,Mã Ý tưởng,Chủ đề nội dung/);
  assert.match(
    lines[1],
    /1,ID_01,"Cách tối ưu Hook 3 giây đầu, giữ chân người xem",Hook 3s giữ chân người xem/
  );
  assert.match(lines[1], /Đồng bộ từ Planner,Đã đăng,0\/4 bước đã duyệt/);
  assert.match(lines[2], /2,,Case study khách hàng thực tế/);
  assert.match(lines[2], /Tạo thủ công,Ý tưởng \(Idea\),0\/4 bước đã duyệt/);
  assert.match(lines[2], /Trùng chủ đề/);
});

test('Gợi ý ý tưởng cho ngày chưa có mục lịch: findEmptyCalendarDays, buildDayIdeaSuggestionTaskPrompt và extractSuggestedDayIdeasFromPlannerResult trả về đúng 3 tiêu đề tiềm năng', () => {
  const tiktokProfile = getPresetPlatformProfiles('u1').find((p) => p.id === 'tiktok')!;
  const sampleChannel: Channel = {
    id: 'ch_suggest_1',
    ownerId: 'u1',
    name: 'Kênh AI Creator',
    platformId: 'tiktok',
    channelType: 'Kênh thương hiệu cá nhân',
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z'
  };

  const existingItems: CalendarItem[] = [
    {
      id: 'item_ch_suggest_1_d1',
      ownerId: 'u1',
      channelId: 'ch_suggest_1',
      day: 1,
      topic: 'Bí quyết viết prompt chuẩn cho người mới',
      formatId: tiktokProfile.formats[0].id,
      goal: 'tiếp cận',
      pillar: 'Giáo dục AI',
      origin: 'planner',
      status: 'idea',
      publishedAt: null,
      publishedUrl: null,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    },
    {
      id: 'item_ch_suggest_1_d3',
      ownerId: 'u1',
      channelId: 'ch_suggest_1',
      day: 3,
      topic: 'Sai lầm phổ biến khi tự động hóa quy trình nội dung',
      formatId: tiktokProfile.formats[0].id,
      goal: 'giữ chân',
      pillar: 'Thực chiến',
      origin: 'planner',
      status: 'idea',
      publishedAt: null,
      publishedUrl: null,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z'
    }
  ];

  // Ngày 1 và Ngày 3 đã có mục lịch -> Ngày 2 là ngày trống đầu tiên trong khoảng 1..5
  const emptyDays5 = findEmptyCalendarDays(existingItems, 5);
  assert.deepEqual(emptyDays5, [2, 4, 5]);

  const prompt = buildDayIdeaSuggestionTaskPrompt({
    day: 2,
    channel: sampleChannel,
    platformProfile: tiktokProfile,
    existingItems
  });
  assert.match(prompt, /NGÀY 2 \(CHƯA CÓ MỤC LỊCH\)/);
  assert.match(prompt, /3 tiêu đề nội dung tiềm năng/);
  assert.match(prompt, /Bí quyết viết prompt chuẩn cho người mới/);

  const plannerMockResult = {
    core: {
      ideas: [
        {
          id: 'idea_2_1',
          idea: 'So sánh 3 công cụ tạo kịch bản video ngắn nhanh nhất',
          pillar: 'Công cụ AI',
          goal: 'tiếp cận'
        },
        {
          id: 'idea_2_2',
          idea: 'Quy trình 15 phút biến bài viết dài thành 5 video TikTok',
          pillar: 'Thực chiến',
          goal: 'giữ chân'
        },
        {
          id: 'idea_2_3',
          idea: 'Case study tăng gấp đôi tỷ lệ xem hết video nhờ cấu trúc Hook đảo ngược',
          pillar: 'Tối ưu chuyển đổi',
          goal: 'chuyển đổi'
        }
      ]
    },
    platform: {
      calendar: [
        {
          day: 2,
          idea_id: 'idea_2_1',
          topic: 'Top 3 công cụ AI viết kịch bản TikTok trong 30 giây ai cũng làm được',
          format_id: tiktokProfile.formats[0].id
        },
        {
          day: 2,
          idea_id: 'idea_2_2',
          topic: 'Đừng viết lại từ đầu: Cách nhân bản 1 bài viết thành 5 video triệu view',
          format_id: tiktokProfile.formats[0].id
        },
        {
          day: 2,
          idea_id: 'idea_2_3',
          topic: 'Giải mã công thức Hook đảo ngược giúp giữ chân 80% người xem ở 3 giây đầu',
          format_id: 'invalid_format_fallback'
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const suggestions = extractSuggestedDayIdeasFromPlannerResult({
    result: plannerMockResult,
    day: 2,
    defaultFormatId: tiktokProfile.formats[0].id,
    availableFormatIds: tiktokProfile.formats.map((f) => f.id)
  });

  assert.equal(suggestions.length, 3);
  assert.equal(suggestions[0].day, 2);
  assert.equal(
    suggestions[0].title,
    'Top 3 công cụ AI viết kịch bản TikTok trong 30 giây ai cũng làm được'
  );
  assert.equal(suggestions[0].pillar, 'Công cụ AI');
  assert.equal(suggestions[0].goal, 'tiếp cận');

  assert.equal(
    suggestions[1].title,
    'Đừng viết lại từ đầu: Cách nhân bản 1 bài viết thành 5 video triệu view'
  );
  assert.equal(suggestions[1].goal, 'giữ chân');

  assert.equal(
    suggestions[2].title,
    'Giải mã công thức Hook đảo ngược giúp giữ chân 80% người xem ở 3 giây đầu'
  );
  assert.equal(suggestions[2].goal, 'chuyển đổi');
  // format_id không hợp lệ tự động chuẩn hóa về defaultFormatId
  assert.equal(suggestions[2].formatId, tiktokProfile.formats[0].id);
});

test('reorderCalendarItemsByDragDrop supports swapping days, moving to empty days, same-day ordering, and preserves moved days across Planner reconciliation', () => {
  const channelId = 'ch_dnd_test';
  const ownerId = 'uid_dnd_test';
  const itemDay1 = {
    id: `item_${channelId}_d1`,
    ownerId,
    channelId,
    day: 1,
    formatId: 'tiktok_short_60s',
    pillar: 'Tư duy AI',
    topic: 'Bài viết gốc ngày 1',
    goal: 'tiếp cận',
    status: 'idea' as const,
    publishedAt: '2026-11-01T10:00:00.000Z',
    publishedUrl: '',
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
    origin: 'planner' as const
  };
  const itemDay3 = {
    id: `item_${channelId}_d3`,
    ownerId,
    channelId,
    day: 3,
    formatId: 'tiktok_short_60s',
    pillar: 'Tư duy AI',
    topic: 'Bài viết gốc ngày 3',
    goal: 'chuyển đổi',
    status: 'published' as const,
    publishedAt: '2026-11-03T14:30:00.000Z',
    publishedUrl: '',
    createdAt: '2026-11-01T08:05:00.000Z',
    updatedAt: '2026-11-01T08:05:00.000Z',
    origin: 'planner' as const
  };

  // 1. Kiểm tra shiftIsoDateByDays dịch ngày xuất bản chuẩn xác
  assert.equal(
    shiftIsoDateByDays('2026-11-01T10:00:00.000Z', 4),
    '2026-11-05T10:00:00.000Z'
  );

  // 2. Kéo mục ngày 1 thả vào ngày 5 (ngày trống)
  const moveRes = reorderCalendarItemsByDragDrop({
    items: [itemDay1, itemDay3],
    sourceItemId: itemDay1.id,
    targetDay: 5
  });
  assert.equal(moveRes.changed, true);
  assert.equal(moveRes.modifiedItems.length, 1);
  assert.equal(moveRes.modifiedItems[0].id, itemDay1.id);
  assert.equal(moveRes.modifiedItems[0].day, 5);
  assert.equal(moveRes.modifiedItems[0].publishedAt, '2026-11-05T10:00:00.000Z');
  assert.ok(moveRes.summaryMessage.includes('Ngày 1'));
  assert.ok(moveRes.summaryMessage.includes('Ngày 5'));

  // 3. Kéo mục ngày 1 thả trực tiếp lên mục ngày 3 -> hoán đổi ngày (swap)
  const swapRes = reorderCalendarItemsByDragDrop({
    items: [itemDay1, itemDay3],
    sourceItemId: itemDay1.id,
    targetItemId: itemDay3.id,
    mode: 'swap'
  });
  assert.equal(swapRes.changed, true);
  assert.equal(swapRes.modifiedItems.length, 2);
  const swapped1 = swapRes.modifiedItems.find((i) => i.id === itemDay1.id)!;
  const swapped3 = swapRes.modifiedItems.find((i) => i.id === itemDay3.id)!;
  assert.equal(swapped1.day, 3);
  assert.equal(swapped1.publishedAt, '2026-11-03T10:00:00.000Z');
  assert.equal(swapped3.day, 1);
  assert.equal(swapped3.publishedAt, '2026-11-01T14:30:00.000Z');

  // 4. Kéo hai mục cùng ngày để đổi thứ tự ưu tiên hiển thị
  const itemDay3Second = {
    ...itemDay1,
    id: 'item_manual_same_day',
    day: 3,
    topic: 'Bài viết thứ 2 trong ngày 3',
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:00:00.000Z',
    origin: 'manual' as const
  };
  const sameDayRes = reorderCalendarItemsByDragDrop({
    items: [itemDay3, itemDay3Second],
    sourceItemId: itemDay3Second.id,
    targetItemId: itemDay3.id
  });
  assert.equal(sameDayRes.changed, true);
  assert.equal(sameDayRes.modifiedItems.length, 2);
  const reorderedSecond = sameDayRes.modifiedItems.find((i) => i.id === itemDay3Second.id)!;
  const reorderedFirst = sameDayRes.modifiedItems.find((i) => i.id === itemDay3.id)!;
  assert.ok(
    Date.parse(reorderedSecond.createdAt) < Date.parse(reorderedFirst.createdAt)
  );

  // 5. Khi reconcileCalendarItemsWithPlannerOutput chạy lại, mục Planner đã được kéo sang ngày mới phải giữ nguyên ngày mới
  const reconciled = reconcileCalendarItemsWithPlannerOutput({
    ownerId,
    channelId,
    existingItems: [swapped1, swapped3],
    plannerOutput: {
      createdAt: '2026-11-01T07:00:00.000Z',
      approvedAt: '2026-11-01T07:05:00.000Z',
      platformIdAtCreation: 'tiktok',
      result: {
        core: {
          pillars: ['Tư duy AI'],
          ideas: [
            { id: 'idea_1', pillar: 'Tư duy AI', idea: 'Bài viết gốc ngày 1', goal: 'tiếp cận' },
            { id: 'idea_3', pillar: 'Tư duy AI', idea: 'Bài viết gốc ngày 3', goal: 'chuyển đổi' }
          ],
          reuse_plan: {}
        },
        platform: {
          calendar: [
            { day: 1, idea_id: 'idea_1', format_id: 'tiktok_short_60s', topic: 'Bài viết gốc ngày 1' },
            { day: 3, idea_id: 'idea_3', format_id: 'tiktok_short_60s', topic: 'Bài viết gốc ngày 3' }
          ]
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    }
  });
  const rec1 = reconciled.items.find((i) => i.id === itemDay1.id)!;
  const rec3 = reconciled.items.find((i) => i.id === itemDay3.id)!;
  assert.equal(rec1.day, 3);
  assert.equal(rec3.day, 1);

  // 6. Kiểm tra deduplicateChannelCalendarItems giữ nguyên ngày mới của mục đã kéo thả
  const deduped = deduplicateChannelCalendarItems([swapped1, swapped3]);
  assert.equal(deduped.items.length, 2);
  assert.equal(deduped.items.find((i) => i.id === itemDay1.id)?.day, 3);
  assert.equal(deduped.items.find((i) => i.id === itemDay3.id)?.day, 1);

  // 7. Kiểm tra findEmptyCalendarDays cập nhật tức thì khi kéo mục từ Ngày 1 sang Ngày 5
  const emptyBeforeMove = findEmptyCalendarDays([itemDay1, itemDay3], 7);
  assert.deepEqual(emptyBeforeMove, [2, 4, 5, 6, 7]);
  const emptyAfterMove = findEmptyCalendarDays(moveRes.items, 7);
  assert.deepEqual(emptyAfterMove, [1, 2, 4, 6, 7]);

  // 8. Kiểm tra tích hợp cảnh báo xung đột (detectCalendarItemConflicts) khi kéo thả đổi ngày:
  // Hai bài viết có chủ đề khác biệt ở Ngày 1 (10:00Z) và Ngày 3 (12:00Z) -> chưa có xung đột.
  // Khi kéo bài Ngày 1 sang cùng Ngày 3 (chế độ move) -> cách nhau 2h (< 12h) và cùng Ngày 3 -> phát sinh cảnh báo close_publish_time;
  // Khi kéo tách sang Ngày 6 -> cảnh báo tự động được xóa bỏ.
  const distinctDay1 = {
    ...itemDay1,
    topic: 'Hướng dẫn thiết lập ánh sáng studio tại nhà cho người mới'
  };
  const distinctDay3 = {
    ...itemDay3,
    topic: 'Phân tích thuật toán phân phối xu hướng âm thanh ngắn',
    publishedAt: '2026-11-03T12:00:00.000Z'
  };
  const conflictsBeforeDrag = detectCalendarItemConflicts([distinctDay1, distinctDay3]);
  assert.equal(conflictsBeforeDrag.size, 0);

  const moveIntoSameDayRes = reorderCalendarItemsByDragDrop({
    items: [distinctDay1, distinctDay3],
    sourceItemId: distinctDay1.id,
    targetItemId: distinctDay3.id,
    mode: 'move'
  });
  assert.equal(moveIntoSameDayRes.changed, true);
  assert.equal(moveIntoSameDayRes.sourceItem?.day, 3);
  assert.equal(moveIntoSameDayRes.sourceItem?.publishedAt, '2026-11-03T10:00:00.000Z');

  const conflictsAfterSameDayMove = detectCalendarItemConflicts(moveIntoSameDayRes.items);
  assert.equal(conflictsAfterSameDayMove.has(distinctDay1.id), true);
  assert.equal(conflictsAfterSameDayMove.has(distinctDay3.id), true);
  assert.equal(conflictsAfterSameDayMove.get(distinctDay1.id)?.hasClosePublishTime, true);

  // Kéo tách mục vừa trùng sang Ngày 6 -> giải tỏa xung đột
  const moveAwayRes = reorderCalendarItemsByDragDrop({
    items: moveIntoSameDayRes.items,
    sourceItemId: distinctDay1.id,
    targetDay: 6
  });
  const conflictsAfterMoveAway = detectCalendarItemConflicts(moveAwayRes.items);
  assert.equal(conflictsAfterMoveAway.size, 0);
});

test('resolvePersistedChannelId giữ đúng kênh đã chọn sau khi reload trang (F5) và fallback an toàn khi kênh bị xóa', () => {
  const channels = [
    { id: 'ch_archived', status: 'archived' },
    { id: 'ch_default', status: 'active' },
    { id: 'ch_second', status: 'active' }
  ];

  // 1. Khi reload, currentSelectedId đã được khởi tạo từ localStorage -> giữ nguyên kênh đang chọn
  assert.equal(
    resolvePersistedChannelId({
      channels,
      currentSelectedId: 'ch_second',
      savedSelectedId: 'ch_second'
    }),
    'ch_second'
  );

  // 2. Khi currentSelectedId rỗng hoặc thuộc kênh cũ không tồn tại trong Firestore -> khôi phục từ savedSelectedId
  assert.equal(
    resolvePersistedChannelId({
      channels,
      currentSelectedId: 'ch_initial_1',
      savedSelectedId: 'ch_second'
    }),
    'ch_second'
  );

  // 3. Khi kênh đã lưu bị xóa khỏi danh sách -> fallback sang kênh active đầu tiên (bỏ qua kênh archived)
  assert.equal(
    resolvePersistedChannelId({
      channels,
      currentSelectedId: 'ch_deleted',
      savedSelectedId: 'ch_deleted'
    }),
    'ch_default'
  );

  // 4. Khi tất cả kênh đều archived -> fallback về kênh đầu tiên
  assert.equal(
    resolvePersistedChannelId({
      channels: [{ id: 'ch_arch_1', status: 'archived' }, { id: 'ch_arch_2', status: 'archived' }],
      currentSelectedId: '',
      savedSelectedId: ''
    }),
    'ch_arch_1'
  );

  // 5. Khi danh sách kênh rỗng -> trả về chuỗi rỗng
  assert.equal(
    resolvePersistedChannelId({
      channels: [],
      currentSelectedId: 'ch_second',
      savedSelectedId: 'ch_second'
    }),
    ''
  );
});

test('computeElapsedSecondsFromStart giữ nguyên tiến độ thẻ progress khi chuyển tab rồi quay lại Pipeline', () => {
  const startedAtMs = 1_700_000_000_000;

  // Khi vừa bắt đầu (t=0s)
  const elapsed0 = computeElapsedSecondsFromStart(startedAtMs, startedAtMs);
  assert.equal(elapsed0, 0);
  const prog0 = computeAgentProcessingProgress('research', elapsed0);
  assert.equal(prog0.percent, 15);
  assert.equal(prog0.activeStageIndex, 0);

  // Chuyển sang Hồ sơ kênh lúc 4s, ở đó 8s rồi quay lại Pipeline lúc 12s -> tiếp tục từ 12s thay vì reset về 0s
  const elapsedAfterReturn = computeElapsedSecondsFromStart(startedAtMs, startedAtMs + 12_400);
  assert.equal(elapsedAfterReturn, 12);
  const progAfterReturn = computeAgentProcessingProgress('research', elapsedAfterReturn);
  assert.equal(progAfterReturn.formattedElapsed, '00:12');
  assert.ok(progAfterReturn.percent > prog0.percent);
  assert.ok(progAfterReturn.activeStageIndex >= 2);

  // Mốc thời gian rỗng / không hợp lệ / ở tương lai -> trả về 0 an toàn
  assert.equal(computeElapsedSecondsFromStart(undefined, startedAtMs + 5000), 0);
  assert.equal(computeElapsedSecondsFromStart(null, startedAtMs + 5000), 0);
  assert.equal(computeElapsedSecondsFromStart(startedAtMs + 10_000, startedAtMs), 0);
});

test('resolveDefaultDrawerStepSubViewMode mặc định studio_only cho các bước có Xưởng Media & Drive', () => {
  assert.equal(resolveDefaultDrawerStepSubViewMode(true), 'studio_only');
  assert.equal(resolveDefaultDrawerStepSubViewMode(false), 'compact_both');
});

test('MAX_INPUT_CHARS = 60.000, video_gen chiếu gọn scene_images, và previous_version_snapshot tự co giãn theo ngân sách', () => {
  assert.equal(OPTIMIZATION_CONSTANTS.MAX_INPUT_CHARS, 60000);

  const plat = getPresetPlatformProfiles('local')[0];
  const now = '2026-12-10T00:00:00.000Z';
  const ch: Channel = {
    id: 'ch_long_episode',
    ownerId: 'local',
    name: 'Kênh Phim Ngắn Gia Đình',
    platformId: plat.id,
    channelType: plat.channelTypes[0] || 'Short',
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Phim ngắn gia đình Việt Nam',
      audience: 'Khán giả 25-45 tuổi',
      tone: 'Ấm áp, kịch tính đời thường',
      contentLanguage: 'Tiếng Việt'
    },
    createdAt: now,
    updatedAt: now
  };
  const item: CalendarItem = {
    id: 'item_long_1',
    ownerId: 'local',
    channelId: ch.id,
    day: 1,
    topic: 'Quyển sổ đi chợ và sự thật phía sau bữa cơm tối',
    formatId: plat.formats[0]?.id || 'short_vertical',
    goal: 'giữ chân',
    pillar: 'Gia đình',
    origin: 'planner',
    status: 'in_progress',
    publishedAt: null,
    publishedUrl: null,
    createdAt: now,
    updatedAt: now
  };

  // Tạo bản 6a có 15 cảnh với prompt ảnh tiếng Anh dài ~1.400 ký tự mỗi cảnh (>21.000 ký tự nếu không chiếu gọn)
  const heavySceneImages = Array.from({ length: 15 }, (_, idx) => ({
    scene: idx + 1,
    shot_code: `${idx + 1}A`,
    is_scene_anchor: true,
    camera_angle: 'Medium wide eye-level',
    location_id: 'LOC_01',
    characters_present: ['CHAR_01', 'CHAR_02'],
    overlay_text_vi: `Cảnh ${idx + 1}: Điểm nhấn cảm xúc`,
    text_position: 'bottom_safe',
    visual_goal: `Thể hiện diễn biến cảnh ${idx + 1}`,
    composition_notes: 'CHAR_01 bên trái, CHAR_02 bên phải',
    base_prompt_en:
      `Cinematic 35mm medium wide shot in warm Vietnamese family dining room for scene ${idx + 1}. ` +
      'Detailed photography lighting texture wardrobe prop continuity block. '.repeat(20),
    negative_prompt_en: 'text, watermark, logo, blurry, distorted anatomy, extra fingers, lowres '.repeat(6)
  }));

  const approvedOutputs: AgentOutput[] = [
    {
      id: 'out_script',
      ownerId: 'local',
      channelId: ch.id,
      itemId: item.id,
      agentId: 'script',
      platformIdAtCreation: plat.id,
      version: 1,
      status: 'approved',
      inherited: false,
      notes: '',
      inputHash: 'hs',
      result: {
        core: { key_message: 'Tình thương giấu sau sự nghiêm khắc' },
        platform: {
          script: Array.from({ length: 15 }, (_, i) => `Cảnh ${i + 1}: Lời thoại và hành động chi tiết cho cảnh ${i + 1}.`).join('\n'),
          dialogue_lines: Array.from({ length: 15 }, (_, i) => ({
            scene: i + 1,
            speaker_code: i % 2 === 0 ? 'CHAR_01' : 'CHAR_02',
            line_vi: `Câu thoại cảm xúc số ${i + 1}`
          }))
        },
        assumptions: [],
        verify_next: [],
        sources: []
      },
      createdAt: now,
      approvedAt: now
    },
    {
      id: 'out_6a',
      ownerId: 'local',
      channelId: ch.id,
      itemId: item.id,
      agentId: 'image_gen',
      platformIdAtCreation: plat.id,
      version: 1,
      status: 'approved',
      inherited: false,
      notes: '',
      inputHash: 'hi',
      result: {
        core: {
          visual_style_guide: 'Naturalistic Vietnamese cinema 35mm',
          character_consistency_notes: 'Keep CHAR_01 emerald ao ba ba',
          cast_sheet: [{ code: 'CHAR_01', name: 'Mẹ chồng' }],
          scene_bible: [{ id: 'LOC_01', name_vi: 'Phòng ăn', setting_dna_en: 'Warm dining room' }]
        },
        platform: {
          scene_images: heavySceneImages
        },
        assumptions: [],
        verify_next: [],
        sources: []
      },
      createdAt: now,
      approvedAt: now
    }
  ];

  const heavyPrevVideoGen: AgentOutput = {
    id: 'out_6b_v1',
    ownerId: 'local',
    channelId: ch.id,
    itemId: item.id,
    agentId: 'video_gen',
    platformIdAtCreation: plat.id,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    inputHash: 'hv1',
    result: {
      core: {
        pacing_plan: 'Nhịp dựng 6b v1 '.repeat(120),
        audio_direction: 'Hướng dẫn âm thanh v1 '.repeat(120)
      },
      platform: {
        scene_clips: Array.from({ length: 15 }, (_, i) => ({
          scene: i + 1,
          shot_code: `${i + 1}A`,
          motion_prompt_en: `Slow push-in camera motion for scene ${i + 1}. `.repeat(15),
          spoken_line_vi: `Câu thoại ${i + 1}`
        }))
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: now,
    approvedAt: now
  };

  // 1. Khi bật projection cho video_gen + làm lại kèm ghi chú: không vượt ngưỡng và không nhúng negative_prompt_en thừa
  const builtVideo = buildAgentContextXml({
    agentId: 'video_gen',
    channel: ch,
    platformProfile: plat,
    approvedOutputs,
    itemId: item.id,
    calendarItem: item,
    notes: 'Giảm tốc độ máy quay cảnh 1-3 mượt hơn',
    previousOutput: heavyPrevVideoGen
  });

  assert.equal(builtVideo.exceedsLimit, false);
  assert.ok(builtVideo.sectionLengths.approved_context < 16000, `Expected compact approved_context, got ${builtVideo.sectionLengths.approved_context}`);
  assert.ok(builtVideo.contextXml.includes('visual_frame_summary_en'));
  assert.ok(builtVideo.contextXml.includes('LOC_01'));
  assert.ok(builtVideo.contextXml.includes('CHAR_01'));
  assert.ok(!builtVideo.contextXml.includes('negative_prompt_en'));
  assert.ok(builtVideo.contextXml.includes('Giảm tốc độ máy quay cảnh 1-3 mượt hơn'));

  // 2. Khi ngân sách maxInputChars chật hơn: previous_version_snapshot tự co gọn để không đẩy vượt trần mà vẫn giữ nguyên user_notes & canonicalPrefix
  const cleanVideo = buildAgentContextXml({
    agentId: 'video_gen',
    channel: ch,
    platformProfile: plat,
    approvedOutputs,
    itemId: item.id,
    calendarItem: item,
    notes: ''
  });
  const tightCap = cleanVideo.charCount + 2400;
  const fittedRedo = buildAgentContextXml({
    agentId: 'video_gen',
    channel: ch,
    platformProfile: plat,
    approvedOutputs,
    itemId: item.id,
    calendarItem: item,
    notes: 'Giảm tốc độ máy quay cảnh 1-3 mượt hơn',
    previousOutput: heavyPrevVideoGen,
    maxInputChars: tightCap
  });
  assert.equal(fittedRedo.canonicalPrefix, cleanVideo.canonicalPrefix);
  assert.equal(fittedRedo.exceedsLimit, false, `Expected budget-fitted redo <= ${tightCap}, got ${fittedRedo.charCount}`);
  assert.ok(fittedRedo.contextXml.includes('Giảm tốc độ máy quay cảnh 1-3 mượt hơn'));

  // 3. Khi thực sự vượt ngưỡng với Context Projection đang BẬT: thông báo không được gợi ý ngược "Hãy bật công tắc Thu gọn ngữ cảnh"
  const forcedOverflow = buildAgentContextXml({
    agentId: 'video_gen',
    channel: ch,
    platformProfile: plat,
    approvedOutputs,
    itemId: item.id,
    calendarItem: item,
    maxInputChars: 4000,
    optimizationFlags: { enableContextProjection: true }
  });
  assert.equal(forcedOverflow.exceedsLimit, true);
  assert.ok(forcedOverflow.exceedsLimitReason);
  assert.ok(!forcedOverflow.exceedsLimitReason.includes('Hãy bật công tắc "Thu gọn ngữ cảnh'));

  // 4. Khi vượt ngưỡng với Context Projection đang TẮT: giữ gợi ý bật công tắc
  const forcedOverflowUnprojected = buildAgentContextXml({
    agentId: 'video_gen',
    channel: ch,
    platformProfile: plat,
    approvedOutputs,
    itemId: item.id,
    calendarItem: item,
    maxInputChars: 4000,
    optimizationFlags: { enableContextProjection: false }
  });
  assert.equal(forcedOverflowUnprojected.exceedsLimit, true);
  assert.ok(forcedOverflowUnprojected.exceedsLimitReason?.includes('Hãy bật công tắc "Thu gọn ngữ cảnh'));
});

test('buildAgentContextXml: injects compact <target_duration_policy> for explicit video presets, skips non-video formats & auto, and updates inputHash on duration change', () => {
  const presets = getPresetPlatformProfiles('u1');
  const fb = presets.find((p) => p.id === 'facebook')!;
  const now = '2026-01-01T00:00:00.000Z';

  const makeChannel = (preset?: Channel['profile']['targetDurationPreset'], customSec?: number): Channel => ({
    id: 'ch_dur',
    ownerId: 'u1',
    name: 'Kênh Thời Lượng',
    channelType: 'primary',
    status: 'active',
    platformId: fb.id,
    profile: {
      ...createDefaultChannelProfile(),
      ...(preset ? { targetDurationPreset: preset } : {}),
      ...(customSec !== undefined ? { targetDurationCustomSec: customSec } : {})
    },
    createdAt: now,
    updatedAt: now
  });

  const makeItem = (
    formatId: string,
    preset?: CalendarItem['targetDurationPreset'],
    customSec?: number
  ): CalendarItem => ({
    id: 'item_dur',
    ownerId: 'u1',
    channelId: 'ch_dur',
    day: 5,
    pillar: 'Drama',
    topic: 'Cuộc gọi lúc nửa đêm',
    formatId,
    goal: 'engagement',
    status: 'idea',
    origin: 'manual',
    publishedAt: null,
    publishedUrl: '',
    ...(preset ? { targetDurationPreset: preset } : {}),
    ...(customSec !== undefined ? { targetDurationCustomSec: customSec } : {}),
    createdAt: now,
    updatedAt: now
  });

  // 1. Auto / omitted -> NO <target_duration_policy> (100% backward compatible)
  const autoRes = buildAgentContextXml({
    agentId: 'script',
    channel: makeChannel(),
    platformProfile: fb,
    approvedOutputs: [],
    itemId: 'item_dur',
    calendarItem: makeItem('reels')
  });
  assert.ok(!autoRes.contextXml.includes('<target_duration_policy>'));
  assert.equal(autoRes.sectionLengths.target_duration_policy, undefined);

  // 2. Explicit Channel preset + video format -> injects compact <target_duration_policy> (<= 250 chars) across pipeline agents
  const fastChannel = makeChannel('fast_25_40');
  const reelsItem = makeItem('reels');
  for (const agentId of ['research', 'planner', 'script', 'production', 'image_gen', 'video_gen'] as AgentId[]) {
    const built = buildAgentContextXml({
      agentId,
      channel: fastChannel,
      platformProfile: fb,
      approvedOutputs: [],
      itemId: reelsItem.id,
      calendarItem: reelsItem
    });
    assert.ok(
      built.contextXml.includes('<target_duration_policy>'),
      `Expected <target_duration_policy> for agent ${agentId}`
    );
    assert.ok(built.contextXml.includes('preset=fast_25_40 | target=25-40s'));
    assert.ok(
      built.sectionLengths.target_duration_policy > 0 && built.sectionLengths.target_duration_policy <= 250,
      `Expected target_duration_policy <= 250 chars, got ${built.sectionLengths.target_duration_policy}`
    );
    assert.ok(built.sectionLengths.approved_context < 16000);
  }

  // 3. Refinement #1: Non-video static formats MUST NOT receive <target_duration_policy> even if Channel has explicit preset
  for (const nonVideoFormat of ['text_photo', 'carousel_album']) {
    const staticItem = makeItem(nonVideoFormat);
    const builtStatic = buildAgentContextXml({
      agentId: 'script',
      channel: fastChannel,
      platformProfile: fb,
      approvedOutputs: [],
      itemId: staticItem.id,
      calendarItem: staticItem
    });
    assert.ok(
      !builtStatic.contextXml.includes('<target_duration_policy>'),
      `Expected NO <target_duration_policy> for non-video format ${nonVideoFormat}`
    );
    assert.equal(builtStatic.sectionLengths.target_duration_policy, undefined);
  }

  // 4. Item override wins & changing preset or customSec produces distinct contextXml (guarantees inputHash refresh)
  const custom45 = buildAgentContextXml({
    agentId: 'script',
    channel: fastChannel,
    platformProfile: fb,
    approvedOutputs: [],
    itemId: 'item_dur',
    calendarItem: makeItem('reels', 'custom', 45)
  });
  const custom150 = buildAgentContextXml({
    agentId: 'script',
    channel: fastChannel,
    platformProfile: fb,
    approvedOutputs: [],
    itemId: 'item_dur',
    calendarItem: makeItem('reels', 'custom', 150)
  });
  assert.ok(custom45.contextXml.includes('preset=custom'));
  assert.ok(custom45.contextXml.includes('(~45s)'));
  assert.ok(custom150.contextXml.includes('(~150s)'));
  assert.ok(custom150.contextXml.includes('CHAR_xx/LOC_xx'));
  assert.notEqual(custom45.contextXml, custom150.contextXml);
  assert.notEqual(
    computeAgentInputHash({
      agentId: 'script',
      model: 'gemini-2.5-flash',
      temperature: 0.7,
      canonicalContext: custom45.contextXml
    }),
    computeAgentInputHash({
      agentId: 'script',
      model: 'gemini-2.5-flash',
      temperature: 0.7,
      canonicalContext: custom150.contextXml
    })
  );

  // 5. Item override = 'auto' suppresses Channel default preset
  const itemAutoOverride = buildAgentContextXml({
    agentId: 'script',
    channel: fastChannel,
    platformProfile: fb,
    approvedOutputs: [],
    itemId: 'item_dur',
    calendarItem: makeItem('reels', 'auto')
  });
  assert.ok(!itemAutoOverride.contextXml.includes('<target_duration_policy>'));
});

test('v8 context protection: compactApprovedContextToBudget is pure, immutable, deterministic, and guarantees valid JSON <= 16000 even for huge short-item arrays', () => {
  // 1. Immutability & Determinism on large multi-shot payload
  const hugeUpstream: Record<string, unknown> = {
    script: {
      core: { key_message: 'Thông điệp cốt lõi' },
      platform: {
        script: {
          hook: 'Mở đầu rất dài '.repeat(220),
          main: 'Thân bài chi tiết nhiều tình huống '.repeat(400),
          climax: 'Cao trào căng thẳng '.repeat(200)
        },
        voiceover_clean: 'Lời thoại xuyên suốt tập dài '.repeat(450)
      }
    },
    image_gen: {
      core: {
        visual_style_guide: 'Warm cinematic 35mm film aesthetic '.repeat(30),
        cast_sheet: [{ code: 'CHAR_01', name: 'Lan', visual_dna_en: '30yo woman' }]
      },
      platform: {
        scene_images: Array.from({ length: 25 }, (_, i) => ({
          scene: i + 1,
          shot_code: `${i + 1}A`,
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          visual_frame_summary_en: `Detailed cinematic frame description for shot ${i + 1} `.repeat(15),
          visual_goal: `Mục tiêu cảnh ${i + 1} `.repeat(12)
        }))
      }
    },
    handoff_lock_6a: {
      required_shot_codes: Array.from({ length: 25 }, (_, i) => `${i + 1}A`),
      character_sides_lock: { LOC_01: 'CHAR_01 frame left' }
    }
  };

  const originalSnapshot = JSON.parse(JSON.stringify(hugeUpstream));
  const rawSerialized = canonicalJsonStringify(hugeUpstream, false);
  assert.ok(rawSerialized.length > 24000, `Expected raw > 24000 chars, got ${rawSerialized.length}`);

  const compactedA = compactApprovedContextToBudget(hugeUpstream, 16000);
  const compactedB = compactApprovedContextToBudget(hugeUpstream, 16000);

  // Pure & Immutable: original object must not be mutated at all
  assert.deepStrictEqual(hugeUpstream, originalSnapshot);
  // Deterministic: byte-for-byte identical across calls
  assert.equal(compactedA, compactedB);
  assert.ok(compactedA.length <= 16000, `Expected <= 16000 chars, got ${compactedA.length}`);

  const parsedA = JSON.parse(compactedA) as Record<string, unknown>;
  assert.ok(parsedA.handoff_lock_6a, 'Expected handoff_lock_6a preserved');
  assert.deepStrictEqual(
    (parsedA.handoff_lock_6a as { required_shot_codes: string[] }).required_shot_codes,
    Array.from({ length: 25 }, (_, i) => `${i + 1}A`)
  );

  // 2. Hard Budget Fallback: array with hundreds of short items (> 25,000 chars) still outputs valid JSON <= 16000
  const manyShortItems: Record<string, unknown> = {
    research: {
      core: {
        audience_pain_points: Array.from({ length: 1200 }, (_, i) => `p_${i}`),
        content_angles: Array.from({ length: 800 }, (_, i) => ({
          title: `Góc ${i}`,
          why_it_works: `Lý do ${i}`,
          suggested_format_id: 'reels'
        }))
      }
    }
  };
  const manyShortSnapshot = JSON.parse(JSON.stringify(manyShortItems));
  const rawShortLen = canonicalJsonStringify(manyShortItems, false).length;
  assert.ok(rawShortLen > 25000, `Expected raw short-item array > 25000 chars, got ${rawShortLen}`);

  const compactedShortA = compactApprovedContextToBudget(manyShortItems, 16000);
  const compactedShortB = compactApprovedContextToBudget(manyShortItems, 16000);

  assert.deepStrictEqual(manyShortItems, manyShortSnapshot);
  assert.equal(compactedShortA, compactedShortB);
  assert.ok(
    compactedShortA.length <= 16000,
    `Expected fallback valid JSON <= 16000 chars, got ${compactedShortA.length}`
  );
  const parsedShort = JSON.parse(compactedShortA);
  assert.equal(typeof parsedShort, 'object');
  assert.ok(parsedShort !== null);
});

test('v8 context projection & anti-truncation: preserves hard-constraint blocks 100%, delivers resources to research/image_gen/qa and styleLock to production/image_gen/video_gen/video_edit/qa', () => {
  const fb = getPresetPlatformProfiles().find((p) => p.id === 'facebook')!;
  const hardGenreNotes = 'HARD_CONSTRAINT_GENRE_NOTE_MUST_NEVER_BE_TRUNCATED_XYZ987';
  const hardVisualStyle = 'HARD_STYLE_LOCK_35MM_NATURAL_CINEMA_NEVER_TRUNCATE_ABC123';
  const channel: Channel = {
    id: 'ch_v8_guard',
    ownerId: 'u1',
    name: 'Kênh Test v8',
    platformId: 'facebook',
    channelType: 'Fanpage',
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Nhánh A: Gia đình; Nhánh B: Công sở',
      audience: 'Người đi làm 25-40 tuổi',
      tone: 'Đời thực, tiết chế',
      contentGenre: 'short_film_drama',
      contentGenreNotes: hardGenreNotes,
      targetDurationPreset: 'standard_45_75',
      resources: {
        showFace: false,
        tools: 'CleanFrame + Muse AI + CapCut',
        hoursPerWeek: 8,
        adBudget: '0đ'
      },
      styleLock: {
        enabled: true,
        styleNameVi: 'Điện ảnh đời thực ấm',
        visualStyleEn: hardVisualStyle,
        cameraLensEn: '35mm anamorphic',
        lightingColorGradeEn: 'warm 3200K natural indoor light',
        negativeStyleEn: 'no neon, no cartoon',
        updatedAt: '2026-01-01T00:00:00Z'
      }
    },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
  };

  const reelsItem: CalendarItem = {
    id: 'item_v8_1',
    ownerId: 'u1',
    channelId: channel.id,
    day: 1,
    topic: 'Tập mở màn nhiều cảnh',
    pillar: 'Trụ cột 1',
    goal: 'tiếp cận',
    formatId: 'reels',
    status: 'idea',
    origin: 'planner',
    publishedAt: null,
    publishedUrl: '',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
  };

  // 1. resources delivered to research, image_gen, qa under default Context Projection
  for (const agentId of ['research', 'image_gen', 'qa'] as AgentId[]) {
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile: fb,
      approvedOutputs: [],
      itemId: agentId === 'research' ? null : reelsItem.id,
      calendarItem: agentId === 'research' ? undefined : reelsItem
    });
    assert.ok(
      built.contextXml.includes('CleanFrame + Muse AI + CapCut'),
      `Expected resources delivered to ${agentId}`
    );
  }

  // 2. <channel_style_lock> delivered to production, image_gen, video_gen, video_edit, qa when enabled === true
  for (const agentId of ['production', 'image_gen', 'video_gen', 'video_edit', 'qa'] as AgentId[]) {
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile: fb,
      approvedOutputs: [],
      itemId: reelsItem.id,
      calendarItem: reelsItem
    });
    assert.ok(
      built.contextXml.includes('<channel_style_lock>') && built.contextXml.includes(hardVisualStyle),
      `Expected <channel_style_lock> delivered to ${agentId} when enabled=true`
    );
  }

  // Disabled styleLock -> NOT injected
  const disabledChannel: Channel = {
    ...channel,
    profile: {
      ...channel.profile,
      styleLock: { ...channel.profile.styleLock!, enabled: false }
    }
  };
  for (const agentId of ['production', 'image_gen', 'video_gen', 'video_edit', 'qa'] as AgentId[]) {
    const built = buildAgentContextXml({
      agentId,
      channel: disabledChannel,
      platformProfile: fb,
      approvedOutputs: [],
      itemId: reelsItem.id,
      calendarItem: reelsItem
    });
    assert.ok(
      !built.contextXml.includes('<channel_style_lock>'),
      `Expected NO <channel_style_lock> for ${agentId} when enabled=false`
    );
  }

  // 3. Anti-truncation end-to-end in buildAgentContextXml when upstream image_gen + script > 24,000 chars
  const longScriptOutput: AgentOutput = {
    id: 'out_script_long',
    ownerId: 'u1',
    channelId: channel.id,
    itemId: reelsItem.id,
    agentId: 'script',
    version: 1,
    status: 'approved',
    result: {
      core: { key_message: 'Thông điệp chính', content_genre: 'short_film_drama', script_mode: 'dialogue_screenplay' },
      platform: {
        script: {
          hook: 'Mở đầu kịch tính '.repeat(180),
          problem: 'Vấn đề căng thẳng '.repeat(220),
          main: 'Diễn biến chi tiết '.repeat(350),
          climax: 'Cao trào '.repeat(180),
          cta: 'Dư âm kết'
        },
        dialogue_lines: Array.from({ length: 12 }, (_, i) => ({
          scene_no: i + 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Lan',
          emotion_tone: 'bình tĩnh',
          stage_direction: 'nhìn thẳng',
          line_vi: `Câu thoại số ${i + 1} rất tự nhiên`
        })),
        voiceover_clean: 'Toàn bộ lời thoại sạch '.repeat(350),
        on_screen_captions: ['Phụ đề 1', 'Phụ đề 2']
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    inherited: false,
    notes: '',
    approvedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z'
  };

  const longImageOutput: AgentOutput = {
    id: 'out_img_long',
    ownerId: 'u1',
    channelId: channel.id,
    itemId: reelsItem.id,
    agentId: 'image_gen',
    version: 1,
    status: 'approved',
    result: {
      core: {
        visual_style_guide: 'Warm cinematic lighting '.repeat(25),
        character_consistency_notes: 'Keep CHAR_01 locked '.repeat(25),
        cast_sheet: [
          {
            code: 'CHAR_01',
            name: 'Lan',
            role_vi: 'Nhân vật chính',
            visual_dna_vi: 'Nữ 30 tuổi',
            visual_dna_en: '30yo Vietnamese woman',
            default_outfit_en: 'cream blouse',
            signature_props_en: ''
          }
        ],
        scene_bible: [
          {
            id: 'LOC_01',
            name_vi: 'Phòng khách',
            setting_dna_en: 'modest living room',
            lighting_time_en: 'warm tungsten',
            key_props_en: 'wooden table',
            color_palette_en: 'warm amber'
          }
        ]
      },
      platform: {
        aspect_ratio: '9:16',
        scene_images: Array.from({ length: 24 }, (_, i) => ({
          scene: i + 1,
          shot_code: `${i + 1}A`,
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          spatial_blocking: 'CHAR_01 on frame left',
          base_prompt_en: `Medium shot of CHAR_01 seated at table in LOC_01 scene ${i + 1} `.repeat(14),
          visual_frame_summary_en: `Frame summary for shot ${i + 1} `.repeat(14),
          overlay_text_vi: `Cảnh ${i + 1}`,
          text_position: 'bottom_safe',
          visual_goal: `Mục tiêu hình ảnh cảnh ${i + 1} `.repeat(12),
          composition_notes: `Ghi chú bố cục cảnh ${i + 1} `.repeat(10)
        }))
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    inherited: false,
    notes: '',
    approvedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z'
  };

  const builtVideoGenA = buildAgentContextXml({
    agentId: 'video_gen',
    channel,
    platformProfile: fb,
    approvedOutputs: [longScriptOutput, longImageOutput],
    itemId: reelsItem.id,
    calendarItem: reelsItem
  });
  const builtVideoGenB = buildAgentContextXml({
    agentId: 'video_gen',
    channel,
    platformProfile: fb,
    approvedOutputs: [longScriptOutput, longImageOutput],
    itemId: reelsItem.id,
    calendarItem: reelsItem
  });

  // approved_context capped <= 16000, canonicalPrefix stays byte-stable
  assert.ok(
    builtVideoGenA.sectionLengths.approved_context <= 16000,
    `Expected approved_context <= 16000, got ${builtVideoGenA.sectionLengths.approved_context}`
  );
  assert.equal(builtVideoGenA.canonicalPrefix, builtVideoGenB.canonicalPrefix);

  // Structural handoff lock preserved
  assert.ok(builtVideoGenA.contextXml.includes('handoff_lock_6a'));
  assert.ok(builtVideoGenA.contextXml.includes('required_shot_codes'));

  // All hard-constraint blocks 100% intact (zero characters truncated)
  assert.ok(builtVideoGenA.contextXml.includes(hardGenreNotes));
  assert.ok(builtVideoGenA.contextXml.includes('CleanFrame + Muse AI + CapCut'));
  assert.ok(builtVideoGenA.contextXml.includes(hardVisualStyle));
  assert.ok(builtVideoGenA.contextXml.includes('<target_duration_policy>'));
  assert.ok(builtVideoGenA.contextXml.includes('preset=standard_45_75'));
});




