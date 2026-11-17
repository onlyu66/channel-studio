import { getFirebaseOptimizationFlags } from '../../config/firebase.config';
import {
  AgentConfigOverride,
  Channel,
  PipelineStateSummary,
  PlatformProfile
} from '../../types/domain';
import { recordFirestoreRead } from '../../utils/firestoreMetrics';

interface UserSessionCache {
  uid: string;
  platformProfiles?: PlatformProfile[];
  channels?: Channel[];
  agentConfigs?: AgentConfigOverride[];
  pipelineStates: Map<string, PipelineStateSummary>;
  loadedFullSubcollectionsChannels: Set<string>;
}

let activeSessionCache: UserSessionCache | null = null;

function ensureUserCache(uid: string): UserSessionCache {
  if (!activeSessionCache || activeSessionCache.uid !== uid) {
    activeSessionCache = {
      uid,
      pipelineStates: new Map<string, PipelineStateSummary>(),
      loadedFullSubcollectionsChannels: new Set<string>()
    };
  }
  return activeSessionCache;
}

export function getCachedPlatformProfiles(uid: string): PlatformProfile[] | null {
  if (!getFirebaseOptimizationFlags().enableSessionCache) return null;
  const c = ensureUserCache(uid);
  if (c.platformProfiles) {
    recordFirestoreRead(1, { fromCache: true, operationLabel: 'SessionCache: platformProfiles' });
    return c.platformProfiles;
  }
  return null;
}

export function setCachedPlatformProfiles(uid: string, list: PlatformProfile[]): void {
  const c = ensureUserCache(uid);
  c.platformProfiles = [...list];
}

export function getCachedChannels(uid: string): Channel[] | null {
  if (!getFirebaseOptimizationFlags().enableSessionCache) return null;
  const c = ensureUserCache(uid);
  if (c.channels) {
    recordFirestoreRead(1, { fromCache: true, operationLabel: 'SessionCache: channels' });
    return c.channels;
  }
  return null;
}

export function setCachedChannels(uid: string, list: Channel[]): void {
  const c = ensureUserCache(uid);
  c.channels = [...list];
}

export function getCachedAgentConfigs(uid: string): AgentConfigOverride[] | null {
  if (!getFirebaseOptimizationFlags().enableSessionCache) return null;
  const c = ensureUserCache(uid);
  if (c.agentConfigs) {
    recordFirestoreRead(1, { fromCache: true, operationLabel: 'SessionCache: agentConfigs' });
    return c.agentConfigs;
  }
  return null;
}

export function setCachedAgentConfigs(uid: string, list: AgentConfigOverride[]): void {
  const c = ensureUserCache(uid);
  c.agentConfigs = [...list];
}

export function getCachedPipelineState(
  uid: string,
  channelId: string
): PipelineStateSummary | null {
  if (!getFirebaseOptimizationFlags().enableSessionCache) return null;
  const c = ensureUserCache(uid);
  const found = c.pipelineStates.get(channelId);
  if (found) {
    recordFirestoreRead(1, {
      fromCache: true,
      operationLabel: `SessionCache: state/pipeline (${channelId})`
    });
    return found;
  }
  return null;
}

export function setCachedPipelineState(
  uid: string,
  channelId: string,
  summary: PipelineStateSummary
): void {
  const c = ensureUserCache(uid);
  c.pipelineStates.set(channelId, summary);
}

export function removeCachedChannel(uid: string, channelId: string): void {
  const c = ensureUserCache(uid);
  if (c.channels) {
    c.channels = c.channels.filter((ch) => ch.id !== channelId);
  }
  c.pipelineStates.delete(channelId);
  c.loadedFullSubcollectionsChannels.delete(channelId);
}

export function invalidateUserSessionCache(): void {
  activeSessionCache = null;
}
