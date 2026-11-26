import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ServerAgentRunSnapshot,
  buildAgentLockKey,
  buildAgentStepKey,
  formatElapsedCompact,
  getAgentTargetTab,
  normalizeElapsedStartMs,
  reconcileServerAgentRuns
} from './activeAgentRuns';

test('buildAgentStepKey & buildAgentLockKey build canonical keys including adapter special case', () => {
  assert.equal(buildAgentStepKey('research', null), 'research');
  assert.equal(buildAgentStepKey('script', 'item_1'), 'item_1:script');
  assert.equal(buildAgentStepKey('adapter', 'item_1'), 'adapter');
  assert.equal(buildAgentLockKey('ch_1', 'research', null), 'ch_1:research:channel');
  assert.equal(buildAgentLockKey('ch_1', 'script', 'item_1'), 'ch_1:script:item_1');
});

test('normalizeElapsedStartMs compensates for clock skew and never produces future timestamps', () => {
  // Server says run started 15s before serverTimeMs -> client local start is clientNow - 15s
  const normalized = normalizeElapsedStartMs(100_000, 115_000, 500_000);
  assert.equal(normalized, 485_000);

  // If server clock reports startedAt slightly ahead of serverTimeMs -> clamp elapsed to 0
  const clamped = normalizeElapsedStartMs(120_000, 115_000, 500_000);
  assert.equal(clamped, 500_000);
});

test('formatElapsedCompact formats MM:SS cleanly and clamps negative intervals to 00:00', () => {
  assert.equal(formatElapsedCompact(10_000, 10_000), '00:00');
  assert.equal(formatElapsedCompact(10_000, 24_900), '00:14');
  assert.equal(formatElapsedCompact(10_000, 135_000), '02:05');
  assert.equal(formatElapsedCompact(20_000, 10_000), '00:00');
});

test('getAgentTargetTab routes every agent group to the right workspace tab', () => {
  assert.equal(getAgentTargetTab('research'), 'pipeline');
  assert.equal(getAgentTargetTab('strategy'), 'pipeline');
  assert.equal(getAgentTargetTab('planner'), 'pipeline');
  assert.equal(getAgentTargetTab('script'), 'calendar');
  assert.equal(getAgentTargetTab('video_gen'), 'calendar');
  assert.equal(getAgentTargetTab('analytics'), 'analytics');
  assert.equal(getAgentTargetTab('adapter'), 'convert');
});

test('reconcileServerAgentRuns partitions active, completed, failed runs and skips acked IDs', () => {
  const runs: ServerAgentRunSnapshot[] = [
    {
      runId: 'run_running_active_ch',
      channelId: 'ch_1',
      agentId: 'research',
      itemId: null,
      mode: 'standard',
      status: 'running',
      startedAt: 1000,
      updatedAt: 1000
    },
    {
      runId: 'run_running_other_ch',
      channelId: 'ch_2',
      agentId: 'script',
      itemId: 'item_9',
      mode: 'standard',
      status: 'running',
      startedAt: 2000,
      updatedAt: 2000
    },
    {
      runId: 'run_done_fresh',
      channelId: 'ch_1',
      agentId: 'strategy',
      itemId: null,
      mode: 'standard',
      status: 'completed',
      startedAt: 3000,
      updatedAt: 5000,
      completedAt: 5000,
      result: { core: { ok: true }, platform: {}, assumptions: [], verify_next: [], sources: [] }
    },
    {
      runId: 'run_done_acked',
      channelId: 'ch_1',
      agentId: 'planner',
      itemId: null,
      mode: 'standard',
      status: 'completed',
      startedAt: 3100,
      updatedAt: 5100,
      completedAt: 5100,
      result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] }
    },
    {
      runId: 'run_failed_fresh',
      channelId: 'ch_1',
      agentId: 'qa',
      itemId: 'item_3',
      mode: 'standard',
      status: 'failed',
      startedAt: 3200,
      updatedAt: 5200,
      completedAt: 5200,
      error: 'Timeout',
      errorType: 'TIMEOUT',
      retryable: true
    }
  ];

  const reconciled = reconcileServerAgentRuns({
    serverRuns: runs,
    activeChannelId: 'ch_1',
    ackedRunIds: new Set(['run_done_acked'])
  });

  assert.equal(reconciled.allRunning.length, 2);
  assert.equal(reconciled.runningForActiveChannel.length, 1);
  assert.equal(reconciled.runningForActiveChannel[0].runId, 'run_running_active_ch');
  assert.equal(reconciled.recoverableCompleted.length, 1);
  assert.equal(reconciled.recoverableCompleted[0].runId, 'run_done_fresh');
  assert.equal(reconciled.recoverableFailed.length, 1);
  assert.equal(reconciled.recoverableFailed[0].runId, 'run_failed_fresh');
  assert.equal(reconciled.shouldContinuePolling, true);

  const idleReconciled = reconcileServerAgentRuns({
    serverRuns: [runs[2]],
    activeChannelId: 'ch_1',
    ackedRunIds: new Set(['run_done_fresh'])
  });
  assert.equal(idleReconciled.shouldContinuePolling, false);
  assert.equal(idleReconciled.recoverableCompleted.length, 0);
});
