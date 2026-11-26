import { AgentId, AgentResultPayload } from '../types/domain';

export type AgentTargetTab = 'pipeline' | 'calendar' | 'analytics' | 'convert';

export type ServerAgentRunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface ServerAgentRunSnapshot {
  runId: string;
  channelId: string;
  agentId: AgentId;
  itemId: string | null;
  mode: string;
  status: ServerAgentRunStatus;
  startedAt: number;
  updatedAt: number;
  completedAt?: number | null;
  modelUsed?: string;
  result?: AgentResultPayload | null;
  error?: string | null;
  errorType?: string | null;
  retryable?: boolean;
  durationMs?: number;
}

export interface PendingAgentRunMeta {
  channelId: string;
  agentId: AgentId;
  itemId: string | null;
  mode: string;
  notes: string;
  inputHash?: string;
  platformIdAtCreation?: string;
  startedAt: number;
}

export interface ReconcileServerRunsResult {
  allRunning: ServerAgentRunSnapshot[];
  runningForActiveChannel: ServerAgentRunSnapshot[];
  recoverableCompleted: ServerAgentRunSnapshot[];
  recoverableFailed: ServerAgentRunSnapshot[];
  shouldContinuePolling: boolean;
}

const PENDING_RUN_STORAGE_KEY = 'channel_studio_pending_agent_runs_v1';
const PENDING_RUN_TTL_MS = 30 * 60 * 1000;

export function buildAgentStepKey(agentId: AgentId, itemId: string | null | undefined): string {
  if (agentId === 'adapter') return 'adapter';
  return itemId ? `${itemId}:${agentId}` : agentId;
}

export function buildAgentLockKey(
  channelId: string,
  agentId: AgentId,
  itemId: string | null | undefined
): string {
  return `${channelId}:${agentId}:${itemId || 'channel'}`;
}

export function normalizeElapsedStartMs(
  startedAt: number,
  serverTimeMs?: number,
  clientNowMs: number = Date.now()
): number {
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return clientNowMs;
  }
  if (typeof serverTimeMs === 'number' && Number.isFinite(serverTimeMs) && serverTimeMs > 0) {
    const serverElapsed = Math.max(0, serverTimeMs - startedAt);
    return clientNowMs - serverElapsed;
  }
  return Math.min(startedAt, clientNowMs);
}

export function formatElapsedCompact(startedAtMs: number, nowMs: number = Date.now()): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getAgentTargetTab(agentId: AgentId): AgentTargetTab {
  if (agentId === 'research' || agentId === 'strategy' || agentId === 'planner') {
    return 'pipeline';
  }
  if (agentId === 'analytics') {
    return 'analytics';
  }
  if (agentId === 'adapter') {
    return 'convert';
  }
  return 'calendar';
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // ignore storage restrictions
  }
  return null;
}

function readAllPendingRunMeta(nowMs: number = Date.now()): Record<string, PendingAgentRunMeta> {
  const storage = getSafeSessionStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(PENDING_RUN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PendingAgentRunMeta>;
    if (!parsed || typeof parsed !== 'object') return {};
    const fresh: Record<string, PendingAgentRunMeta> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (
        val &&
        typeof val === 'object' &&
        typeof val.startedAt === 'number' &&
        nowMs - val.startedAt <= PENDING_RUN_TTL_MS
      ) {
        fresh[key] = val;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

export function savePendingRunMeta(meta: PendingAgentRunMeta): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    const all = readAllPendingRunMeta();
    const lockKey = buildAgentLockKey(meta.channelId, meta.agentId, meta.itemId);
    all[lockKey] = meta;
    storage.setItem(PENDING_RUN_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPendingRunMeta(
  channelId: string,
  agentId: AgentId,
  itemId: string | null | undefined
): PendingAgentRunMeta | null {
  const all = readAllPendingRunMeta();
  const lockKey = buildAgentLockKey(channelId, agentId, itemId);
  return all[lockKey] || null;
}

export function clearPendingRunMeta(
  channelId: string,
  agentId: AgentId,
  itemId: string | null | undefined
): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    const all = readAllPendingRunMeta();
    const lockKey = buildAgentLockKey(channelId, agentId, itemId);
    if (lockKey in all) {
      delete all[lockKey];
      storage.setItem(PENDING_RUN_STORAGE_KEY, JSON.stringify(all));
    }
  } catch {
    // ignore
  }
}

export function reconcileServerAgentRuns(params: {
  serverRuns: ServerAgentRunSnapshot[];
  activeChannelId: string | null | undefined;
  ackedRunIds: ReadonlySet<string>;
}): ReconcileServerRunsResult {
  const allRunning: ServerAgentRunSnapshot[] = [];
  const runningForActiveChannel: ServerAgentRunSnapshot[] = [];
  const recoverableCompleted: ServerAgentRunSnapshot[] = [];
  const recoverableFailed: ServerAgentRunSnapshot[] = [];

  for (const run of params.serverRuns) {
    if (!run || typeof run.runId !== 'string' || !run.agentId) continue;

    if (run.status === 'running') {
      allRunning.push(run);
      if (!params.activeChannelId || run.channelId === params.activeChannelId) {
        runningForActiveChannel.push(run);
      }
      continue;
    }

    if (params.ackedRunIds.has(run.runId)) {
      continue;
    }

    if (run.status === 'completed' && run.result && typeof run.result === 'object') {
      recoverableCompleted.push(run);
    } else if (run.status === 'failed') {
      recoverableFailed.push(run);
    }
  }

  return {
    allRunning,
    runningForActiveChannel,
    recoverableCompleted,
    recoverableFailed,
    shouldContinuePolling: allRunning.length > 0
  };
}
