import {
  DialogueLineItem,
  DialogueLineTake,
  DialogueTimelineEntry,
  StitchedDialogueMaster
} from '../utils/phonicDialogueStudio';
import {
  BgmGrooveSelection,
  BgmScriptPayload,
  DualSpeakerConfig,
  PhonicAudioTake,
  PhonicBgmEngine,
  PhonicTtsMode,
  PhonicVoiceEngine,
  TtsScriptPayload
} from '../utils/phonicStudioEngine';

const PHONIC_IDB_NAME = 'channel_studio_phonic_sessions_v1';
const PHONIC_IDB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const AUDIO_BLOBS_STORE = 'audio_blobs';
const IDB_TIMEOUT_MS = 6000;
const MAX_PERSISTED_TAKES_PER_KIND = 4;

export interface PersistedDialogueLineTakeMeta {
  blobKey: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  engineLabel: string;
  voiceLabel: string;
  contentHash: string;
  renderedAt: string;
}

export interface PersistedDialogueLineMeta {
  id: string;
  sceneNumber: number | null;
  speakerId: string;
  text: string;
  styleOverride: string;
  rateOffsetOverride: number;
  pauseAfterMs: number;
  renderState: 'idle' | 'rendering' | 'ready' | 'error';
  errorMessage: string | null;
  takeMeta: PersistedDialogueLineTakeMeta | null;
}

export interface PersistedStitchedMasterMeta {
  blobKey: string;
  mimeType: string;
  sizeBytes: number;
  totalDurationSec: number;
  lineCount: number;
  timelineEntries: DialogueTimelineEntry[];
  srtWithSpeaker: string;
  srtClean: string;
  createdAt: string;
  snapshotKey: string;
  includeSpeakerInSrt: boolean;
}

export interface PersistedPhonicTakeMeta {
  id: string;
  kind: 'voiceover' | 'bgm';
  blobKey: string;
  mimeType: string;
  createdAt: string;
  mode: PhonicTtsMode;
  engineLabel: string;
  voiceLabel: string;
  styleSummary: string;
  scriptPreview: string;
  durationSec: number;
  estimatedDurationSec: number;
  sizeBytes: number;
}

export interface PersistedPhonicSessionRecord {
  sessionKey: string;
  channelId: string;
  itemId: string;
  sourceSyncKey: string;
  ttsMode: PhonicTtsMode;
  voiceEngine: PhonicVoiceEngine;
  bgmEngine: PhonicBgmEngine;
  selectedTtsModel: string;
  selectedMusicModel: string;
  selectedBgmGroove: BgmGrooveSelection;
  dialogueSourceLabel: string;
  dialogueLines: PersistedDialogueLineMeta[];
  masterMeta: PersistedStitchedMasterMeta | null;
  takes: PersistedPhonicTakeMeta[];
  activeVoiceTakeId: string | null;
  activeBgmTakeId: string | null;
  voicePayload?: TtsScriptPayload;
  bgmPayload?: BgmScriptPayload;
  dualConfig?: DualSpeakerConfig;
  includeSpeakerInSrt?: boolean;
  applyDuckingToBgm?: boolean;
  showJsonEditor?: boolean;
  updatedAt: string;
}

export interface PersistedPhonicAudioBlobRecord {
  blobKey: string;
  sessionKey: string;
  mimeType: string;
  bytes: Uint8Array;
  signature: string;
  updatedAt: string;
}

export interface PhonicSessionSnapshotInput {
  channelId: string;
  itemId: string;
  sourceSyncKey: string;
  ttsMode: PhonicTtsMode;
  voiceEngine: PhonicVoiceEngine;
  bgmEngine: PhonicBgmEngine;
  selectedTtsModel: string;
  selectedMusicModel: string;
  selectedBgmGroove: BgmGrooveSelection;
  dialogueSourceLabel: string;
  dialogueLines: DialogueLineItem[];
  masterResult: StitchedDialogueMaster | null;
  masterSnapshotKey: string;
  includeSpeakerInSrt: boolean;
  applyDuckingToBgm?: boolean;
  showJsonEditor?: boolean;
  takes: PhonicAudioTake[];
  activeVoiceTakeId: string | null;
  activeBgmTakeId: string | null;
  voicePayload: TtsScriptPayload;
  bgmPayload: BgmScriptPayload;
  dualConfig: DualSpeakerConfig;
}

export interface HydratedPhonicSession {
  sessionKey: string;
  channelId: string;
  itemId: string;
  sourceSyncKey: string;
  ttsMode: PhonicTtsMode;
  voiceEngine: PhonicVoiceEngine;
  bgmEngine: PhonicBgmEngine;
  selectedTtsModel: string;
  selectedMusicModel: string;
  selectedBgmGroove: BgmGrooveSelection;
  dialogueSourceLabel: string;
  dialogueLines: DialogueLineItem[];
  masterResult: StitchedDialogueMaster | null;
  masterSnapshotKey: string;
  includeSpeakerInSrt: boolean;
  applyDuckingToBgm: boolean;
  showJsonEditor: boolean;
  takes: PhonicAudioTake[];
  activeVoiceTakeId: string | null;
  activeBgmTakeId: string | null;
  voicePayload?: TtsScriptPayload;
  bgmPayload?: BgmScriptPayload;
  dualConfig?: DualSpeakerConfig;
  createdUrls: string[];
  updatedAt: string;
}

export interface PhonicStorageBackend {
  getSession: (sessionKey: string) => Promise<PersistedPhonicSessionRecord | null>;
  putSession: (record: PersistedPhonicSessionRecord) => Promise<void>;
  getBlobsForSession: (sessionKey: string) => Promise<PersistedPhonicAudioBlobRecord[]>;
  putBlob: (record: PersistedPhonicAudioBlobRecord) => Promise<void>;
  deleteBlobsByKeys: (blobKeys: string[]) => Promise<void>;
}

const memorySessions = new Map<string, PersistedPhonicSessionRecord>();
const memoryBlobs = new Map<string, PersistedPhonicAudioBlobRecord>();
const persistedBlobSignatures = new Map<string, string>();

let testStorageBackendOverride: PhonicStorageBackend | null = null;

export function buildPhonicSessionKey(channelId: string, itemId: string): string {
  return `${String(channelId || '').trim()}::${String(itemId || '').trim()}`;
}

export function buildLineBlobKey(sessionKey: string, lineId: string): string {
  return `${sessionKey}::line::${lineId}`;
}

export function buildMasterBlobKey(sessionKey: string): string {
  return `${sessionKey}::master`;
}

export function buildTakeBlobKey(sessionKey: string, takeId: string): string {
  return `${sessionKey}::take::${takeId}`;
}

function defaultCreateObjectUrl(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return `blob:phonic-mock/${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeLineTextForMatch(text: string): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Xác định xem sự thay đổi của `phonicSourceSyncKey` có phải là bản nâng cấp Agent mới thực sự
 * (ví dụ người dùng chạy lại Agent 4/6b sinh v2) hay chỉ là quá trình tải bất đồng bộ từ `none -> loaded`
 * ngay sau khi F5/reload ứng dụng.
 */
export function isRealAgentVersionUpgrade(prevKey: string, nextKey: string): boolean {
  if (!prevKey || !nextKey || prevKey === nextKey) return false;
  const prevParts = prevKey.split('|');
  const nextParts = nextKey.split('|');
  if (prevParts.length < 7 || nextParts.length < 7) return false;
  // Khác itemId => chuyển mục lịch, không phải nâng cấp version của cùng mục
  if (prevParts[0] !== nextParts[0]) return false;

  const prevScriptId = prevParts[1];
  const prevScriptVer = Number(prevParts[2] || 0);
  const prevVideoId = prevParts[3];
  const prevVideoVer = Number(prevParts[4] || 0);
  const prevImageId = prevParts[5];
  const prevImageVer = Number(prevParts[6] || 0);

  const nextScriptId = nextParts[1];
  const nextScriptVer = Number(nextParts[2] || 0);
  const nextVideoId = nextParts[3];
  const nextVideoVer = Number(nextParts[4] || 0);
  const nextImageId = nextParts[5];
  const nextImageVer = Number(nextParts[6] || 0);

  // Nếu trước đó chưa có output nào (initial async mount trước khi Firestore trả dữ liệu) => KHÔNG reset
  const prevHadAnyOutput =
    prevScriptId !== 'none' || prevVideoId !== 'none' || prevImageId !== 'none';
  if (!prevHadAnyOutput) return false;

  const scriptUpgraded =
    prevScriptId !== 'none' &&
    nextScriptId !== 'none' &&
    (prevScriptId !== nextScriptId || nextScriptVer > prevScriptVer);
  const videoUpgraded =
    prevVideoId !== 'none' &&
    nextVideoId !== 'none' &&
    (prevVideoId !== nextVideoId || nextVideoVer > prevVideoVer);
  const imageUpgraded =
    prevImageId !== 'none' &&
    nextImageId !== 'none' &&
    (prevImageId !== nextImageId || nextImageVer > prevImageVer);

  return scriptUpgraded || videoUpgraded || imageUpgraded;
}

/**
 * Khi đồng bộ lại câu thoại mới từ Agent 6b / Kịch bản, giữ lại bản thu đã render
 * cho các câu có cùng `(speakerId, nội dung thoại)` để người dùng không bị mất công thu lại.
 */
export function mergeDialogueLinesPreservingTakes(
  freshLines: DialogueLineItem[],
  existingLines: DialogueLineItem[]
): DialogueLineItem[] {
  if (existingLines.length === 0) return freshLines;

  const existingByKey = new Map<string, DialogueLineItem[]>();
  for (const line of existingLines) {
    if (!line.take) continue;
    const key = `${line.speakerId}::${normalizeLineTextForMatch(line.text)}`;
    const bucket = existingByKey.get(key) || [];
    bucket.push(line);
    existingByKey.set(key, bucket);
  }

  return freshLines.map((fresh) => {
    const key = `${fresh.speakerId}::${normalizeLineTextForMatch(fresh.text)}`;
    const bucket = existingByKey.get(key);
    if (!bucket || bucket.length === 0) return fresh;
    const matched = bucket.shift()!;
    return {
      ...fresh,
      styleOverride: matched.styleOverride || fresh.styleOverride,
      rateOffsetOverride: matched.rateOffsetOverride,
      pauseAfterMs: matched.pauseAfterMs,
      renderState: 'ready',
      errorMessage: null,
      take: matched.take
    };
  });
}

function selectTakesToPersist(
  takes: PhonicAudioTake[],
  activeVoiceTakeId: string | null,
  activeBgmTakeId: string | null
): PhonicAudioTake[] {
  const voiceTakes = takes.filter((t) => t.kind === 'voiceover');
  const bgmTakes = takes.filter((t) => t.kind === 'bgm');

  const pickByKind = (list: PhonicAudioTake[], activeId: string | null): PhonicAudioTake[] => {
    const picked: PhonicAudioTake[] = [];
    const seen = new Set<string>();
    if (activeId) {
      const active = list.find((t) => t.id === activeId);
      if (active) {
        picked.push(active);
        seen.add(active.id);
      }
    }
    for (const tk of list) {
      if (picked.length >= MAX_PERSISTED_TAKES_PER_KIND) break;
      if (seen.has(tk.id)) continue;
      picked.push(tk);
      seen.add(tk.id);
    }
    return picked;
  };

  return [
    ...pickByKind(voiceTakes, activeVoiceTakeId),
    ...pickByKind(bgmTakes, activeBgmTakeId)
  ];
}

export async function serializePhonicSessionForStorage(
  input: PhonicSessionSnapshotInput
): Promise<{
  record: PersistedPhonicSessionRecord;
  blobsToSave: PersistedPhonicAudioBlobRecord[];
  activeBlobKeys: Set<string>;
}> {
  const sessionKey = buildPhonicSessionKey(input.channelId, input.itemId);
  const nowIso = new Date().toISOString();
  const blobsToSave: PersistedPhonicAudioBlobRecord[] = [];
  const activeBlobKeys = new Set<string>();

  const dialogueLinesMeta: PersistedDialogueLineMeta[] = [];
  for (const line of input.dialogueLines) {
    let takeMeta: PersistedDialogueLineTakeMeta | null = null;
    if (line.take && line.take.wavBytes && line.take.wavBytes.byteLength > 0) {
      const blobKey = buildLineBlobKey(sessionKey, line.id);
      const mimeType = line.take.blob?.type || 'audio/wav';
      activeBlobKeys.add(blobKey);
      takeMeta = {
        blobKey,
        mimeType,
        durationSec: line.take.durationSec,
        sizeBytes: line.take.sizeBytes || line.take.wavBytes.byteLength,
        engineLabel: line.take.engineLabel,
        voiceLabel: line.take.voiceLabel,
        contentHash: line.take.contentHash,
        renderedAt: line.take.renderedAt
      };
      blobsToSave.push({
        blobKey,
        sessionKey,
        mimeType,
        bytes: new Uint8Array(line.take.wavBytes),
        signature: `${line.take.contentHash}:${line.take.renderedAt}:${line.take.wavBytes.byteLength}`,
        updatedAt: line.take.renderedAt || nowIso
      });
    }

    const normalizedState: PersistedDialogueLineMeta['renderState'] =
      line.renderState === 'rendering'
        ? takeMeta
          ? 'ready'
          : 'idle'
        : takeMeta && line.renderState === 'idle'
          ? 'ready'
          : line.renderState;

    dialogueLinesMeta.push({
      id: line.id,
      sceneNumber: line.sceneNumber,
      speakerId: line.speakerId,
      text: line.text,
      styleOverride: line.styleOverride,
      rateOffsetOverride: line.rateOffsetOverride,
      pauseAfterMs: line.pauseAfterMs,
      renderState: normalizedState,
      errorMessage: line.errorMessage,
      takeMeta
    });
  }

  let masterMeta: PersistedStitchedMasterMeta | null = null;
  if (
    input.masterResult &&
    input.masterResult.wavBytes &&
    input.masterResult.wavBytes.byteLength > 0
  ) {
    const masterBlobKey = buildMasterBlobKey(sessionKey);
    const mimeType = input.masterResult.blob?.type || 'audio/wav';
    activeBlobKeys.add(masterBlobKey);
    masterMeta = {
      blobKey: masterBlobKey,
      mimeType,
      sizeBytes: input.masterResult.sizeBytes || input.masterResult.wavBytes.byteLength,
      totalDurationSec: input.masterResult.totalDurationSec,
      lineCount: input.masterResult.lineCount,
      timelineEntries: input.masterResult.timelineEntries,
      srtWithSpeaker: input.masterResult.srtWithSpeaker,
      srtClean: input.masterResult.srtClean,
      createdAt: input.masterResult.createdAt,
      snapshotKey: input.masterSnapshotKey,
      includeSpeakerInSrt: input.includeSpeakerInSrt
    };
    blobsToSave.push({
      blobKey: masterBlobKey,
      sessionKey,
      mimeType,
      bytes: new Uint8Array(input.masterResult.wavBytes),
      signature: `${input.masterResult.createdAt}:${input.masterResult.wavBytes.byteLength}`,
      updatedAt: input.masterResult.createdAt || nowIso
    });
  }

  const chosenTakes = selectTakesToPersist(
    input.takes,
    input.activeVoiceTakeId,
    input.activeBgmTakeId
  );
  const persistedTakes: PersistedPhonicTakeMeta[] = [];
  for (const tk of chosenTakes) {
    if (!tk.blob) continue;
    const blobKey = buildTakeBlobKey(sessionKey, tk.id);
    const mimeType = tk.blob.type || 'audio/wav';
    const signature = `${tk.id}:${tk.createdAt}:${tk.sizeBytes || tk.blob.size}`;
    activeBlobKeys.add(blobKey);
    persistedTakes.push({
      id: tk.id,
      kind: tk.kind,
      blobKey,
      mimeType,
      createdAt: tk.createdAt,
      mode: tk.mode,
      engineLabel: tk.engineLabel,
      voiceLabel: tk.voiceLabel,
      styleSummary: tk.styleSummary,
      scriptPreview: tk.scriptPreview,
      durationSec: tk.durationSec,
      estimatedDurationSec: tk.estimatedDurationSec,
      sizeBytes: tk.sizeBytes || tk.blob.size
    });

    // Chỉ đọc Blob -> Uint8Array nếu blobKey này chưa có signature giống hệt trong bộ đệm
    if (persistedBlobSignatures.get(blobKey) !== signature || !memoryBlobs.has(blobKey)) {
      const ab = await tk.blob.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (bytes.byteLength > 0) {
        blobsToSave.push({
          blobKey,
          sessionKey,
          mimeType,
          bytes,
          signature,
          updatedAt: tk.createdAt || nowIso
        });
      }
    }
  }

  const record: PersistedPhonicSessionRecord = {
    sessionKey,
    channelId: input.channelId,
    itemId: input.itemId,
    sourceSyncKey: input.sourceSyncKey,
    ttsMode: input.ttsMode,
    voiceEngine: input.voiceEngine,
    bgmEngine: input.bgmEngine,
    selectedTtsModel: input.selectedTtsModel,
    selectedMusicModel: input.selectedMusicModel,
    selectedBgmGroove: input.selectedBgmGroove,
    dialogueSourceLabel: input.dialogueSourceLabel,
    dialogueLines: dialogueLinesMeta,
    masterMeta,
    takes: persistedTakes,
    activeVoiceTakeId: input.activeVoiceTakeId,
    activeBgmTakeId: input.activeBgmTakeId,
    voicePayload: input.voicePayload,
    bgmPayload: input.bgmPayload,
    dualConfig: input.dualConfig,
    includeSpeakerInSrt: input.includeSpeakerInSrt,
    applyDuckingToBgm: Boolean(input.applyDuckingToBgm),
    showJsonEditor: Boolean(input.showJsonEditor),
    updatedAt: nowIso
  };

  return { record, blobsToSave, activeBlobKeys };
}

export function hydratePhonicSessionFromStorage(
  record: PersistedPhonicSessionRecord,
  blobMap: Map<string, PersistedPhonicAudioBlobRecord>,
  createObjectUrl: (blob: Blob) => string = defaultCreateObjectUrl
): HydratedPhonicSession {
  const createdUrls: string[] = [];

  const dialogueLines: DialogueLineItem[] = (record.dialogueLines || []).map((meta) => {
    let take: DialogueLineTake | null = null;
    if (meta.takeMeta) {
      const blobRec = blobMap.get(meta.takeMeta.blobKey);
      if (blobRec && blobRec.bytes && blobRec.bytes.byteLength > 0) {
        const bytesCopy = new Uint8Array(blobRec.bytes);
        const blob = new Blob([bytesCopy], {
          type: blobRec.mimeType || meta.takeMeta.mimeType || 'audio/wav'
        });
        const audioUrl = createObjectUrl(blob);
        createdUrls.push(audioUrl);
        take = {
          blob,
          audioUrl,
          wavBytes: bytesCopy,
          durationSec: meta.takeMeta.durationSec,
          sizeBytes: meta.takeMeta.sizeBytes || bytesCopy.byteLength,
          engineLabel: meta.takeMeta.engineLabel,
          voiceLabel: meta.takeMeta.voiceLabel,
          contentHash: meta.takeMeta.contentHash,
          renderedAt: meta.takeMeta.renderedAt
        };
      }
    }

    const restoredState: DialogueLineItem['renderState'] = take
      ? 'ready'
      : meta.renderState === 'error'
        ? 'error'
        : 'idle';

    return {
      id: meta.id,
      sceneNumber: meta.sceneNumber,
      speakerId: meta.speakerId,
      text: meta.text,
      styleOverride: meta.styleOverride || '',
      rateOffsetOverride: Number(meta.rateOffsetOverride) || 0,
      pauseAfterMs: typeof meta.pauseAfterMs === 'number' ? meta.pauseAfterMs : 350,
      renderState: restoredState,
      errorMessage: restoredState === 'error' ? meta.errorMessage : null,
      take
    };
  });

  let masterResult: StitchedDialogueMaster | null = null;
  if (record.masterMeta) {
    const masterBlobRec = blobMap.get(record.masterMeta.blobKey);
    if (masterBlobRec && masterBlobRec.bytes && masterBlobRec.bytes.byteLength > 0) {
      const bytesCopy = new Uint8Array(masterBlobRec.bytes);
      const blob = new Blob([bytesCopy], {
        type: masterBlobRec.mimeType || record.masterMeta.mimeType || 'audio/wav'
      });
      const audioUrl = createObjectUrl(blob);
      createdUrls.push(audioUrl);
      masterResult = {
        wavBytes: bytesCopy,
        blob,
        audioUrl,
        sizeBytes: record.masterMeta.sizeBytes || bytesCopy.byteLength,
        totalDurationSec: record.masterMeta.totalDurationSec,
        lineCount: record.masterMeta.lineCount,
        timelineEntries: Array.isArray(record.masterMeta.timelineEntries)
          ? record.masterMeta.timelineEntries
          : [],
        srtWithSpeaker: record.masterMeta.srtWithSpeaker || '',
        srtClean: record.masterMeta.srtClean || '',
        createdAt: record.masterMeta.createdAt
      };
    }
  }

  const takes: PhonicAudioTake[] = [];
  for (const tkMeta of record.takes || []) {
    const blobRec = blobMap.get(tkMeta.blobKey);
    if (!blobRec || !blobRec.bytes || blobRec.bytes.byteLength === 0) continue;
    const bytesCopy = new Uint8Array(blobRec.bytes);
    const blob = new Blob([bytesCopy], {
      type: blobRec.mimeType || tkMeta.mimeType || 'audio/wav'
    });
    const audioUrl = createObjectUrl(blob);
    createdUrls.push(audioUrl);
    takes.push({
      id: tkMeta.id,
      kind: tkMeta.kind,
      createdAt: tkMeta.createdAt,
      mode: tkMeta.mode,
      engineLabel: tkMeta.engineLabel,
      voiceLabel: tkMeta.voiceLabel,
      styleSummary: tkMeta.styleSummary,
      scriptPreview: tkMeta.scriptPreview,
      durationSec: tkMeta.durationSec,
      estimatedDurationSec: tkMeta.estimatedDurationSec,
      audioUrl,
      blob,
      sizeBytes: tkMeta.sizeBytes || bytesCopy.byteLength
    });
  }

  const hasActiveVoice = takes.some((t) => t.id === record.activeVoiceTakeId && t.kind === 'voiceover');
  const hasActiveBgm = takes.some((t) => t.id === record.activeBgmTakeId && t.kind === 'bgm');
  const resolvedActiveVoiceId = hasActiveVoice
    ? record.activeVoiceTakeId
    : takes.find((t) => t.kind === 'voiceover')?.id || null;
  const resolvedActiveBgmId = hasActiveBgm
    ? record.activeBgmTakeId
    : takes.find((t) => t.kind === 'bgm')?.id || null;

  return {
    sessionKey: record.sessionKey,
    channelId: record.channelId,
    itemId: record.itemId,
    sourceSyncKey: record.sourceSyncKey || '',
    ttsMode: record.ttsMode || 'dialogue',
    voiceEngine: record.voiceEngine || 'edge-free',
    bgmEngine: record.bgmEngine || 'browser-synth',
    selectedTtsModel: record.selectedTtsModel || '',
    selectedMusicModel: record.selectedMusicModel || '',
    selectedBgmGroove: record.selectedBgmGroove || 'auto',
    dialogueSourceLabel: record.dialogueSourceLabel || '',
    dialogueLines,
    masterResult,
    masterSnapshotKey: record.masterMeta?.snapshotKey || '',
    includeSpeakerInSrt:
      typeof record.includeSpeakerInSrt === 'boolean'
        ? record.includeSpeakerInSrt
        : typeof record.masterMeta?.includeSpeakerInSrt === 'boolean'
          ? record.masterMeta.includeSpeakerInSrt
          : true,
    applyDuckingToBgm:
      typeof record.applyDuckingToBgm === 'boolean' ? record.applyDuckingToBgm : false,
    showJsonEditor:
      typeof record.showJsonEditor === 'boolean' ? record.showJsonEditor : false,
    takes,
    activeVoiceTakeId: resolvedActiveVoiceId,
    activeBgmTakeId: resolvedActiveBgmId,
    voicePayload: record.voicePayload,
    bgmPayload: record.bgmPayload,
    dualConfig: record.dualConfig,
    createdUrls,
    updatedAt: record.updatedAt
  };
}

function openPhonicIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
    try {
      const req = indexedDB.open(PHONIC_IDB_NAME, PHONIC_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          db.createObjectStore(SESSIONS_STORE, { keyPath: 'sessionKey' });
        }
        if (!db.objectStoreNames.contains(AUDIO_BLOBS_STORE)) {
          const store = db.createObjectStore(AUDIO_BLOBS_STORE, { keyPath: 'blobKey' });
          store.createIndex('by_session', 'sessionKey', { unique: false });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

const indexedDbBackend: PhonicStorageBackend = {
  async getSession(sessionKey) {
    const db = await openPhonicIndexedDb();
    if (!db) return null;
    return new Promise((resolve) => {
      let settled = false;
      const done = (val: PersistedPhonicSessionRecord | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(val);
      };
      const timer = setTimeout(() => done(null), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction(SESSIONS_STORE, 'readonly');
        const req = tx.objectStore(SESSIONS_STORE).get(sessionKey);
        req.onsuccess = () => done((req.result as PersistedPhonicSessionRecord) || null);
        req.onerror = () => done(null);
        tx.onabort = () => done(null);
      } catch {
        done(null);
      }
    });
  },

  async putSession(record) {
    const db = await openPhonicIndexedDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      const timer = setTimeout(done, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).put(record);
        tx.oncomplete = done;
        tx.onerror = done;
        tx.onabort = done;
      } catch {
        done();
      }
    });
  },

  async getBlobsForSession(sessionKey) {
    const db = await openPhonicIndexedDb();
    if (!db) return [];
    return new Promise((resolve) => {
      let settled = false;
      const done = (rows: PersistedPhonicAudioBlobRecord[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(rows);
      };
      const timer = setTimeout(() => done([]), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction(AUDIO_BLOBS_STORE, 'readonly');
        const store = tx.objectStore(AUDIO_BLOBS_STORE);
        const index = store.index('by_session');
        const req = index.getAll(IDBKeyRange.only(sessionKey));
        req.onsuccess = () => {
          const rows = Array.isArray(req.result)
            ? (req.result as PersistedPhonicAudioBlobRecord[])
            : [];
          done(rows);
        };
        req.onerror = () => done([]);
        tx.onabort = () => done([]);
      } catch {
        done([]);
      }
    });
  },

  async putBlob(record) {
    const db = await openPhonicIndexedDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      const timer = setTimeout(done, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction(AUDIO_BLOBS_STORE, 'readwrite');
        tx.objectStore(AUDIO_BLOBS_STORE).put(record);
        tx.oncomplete = done;
        tx.onerror = done;
        tx.onabort = done;
      } catch {
        done();
      }
    });
  },

  async deleteBlobsByKeys(blobKeys) {
    if (blobKeys.length === 0) return;
    const db = await openPhonicIndexedDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      const timer = setTimeout(done, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction(AUDIO_BLOBS_STORE, 'readwrite');
        const store = tx.objectStore(AUDIO_BLOBS_STORE);
        for (const key of blobKeys) {
          store.delete(key);
        }
        tx.oncomplete = done;
        tx.onerror = done;
        tx.onabort = done;
      } catch {
        done();
      }
    });
  }
};

function getBackend(): PhonicStorageBackend {
  return testStorageBackendOverride || indexedDbBackend;
}

const sessionWriteQueues = new Map<string, Promise<void>>();
const sessionWriteNonces = new Map<string, number>();

function allocateSessionWriteNonce(sessionKey: string): number {
  const nextNonce = (sessionWriteNonces.get(sessionKey) || 0) + 1;
  sessionWriteNonces.set(sessionKey, nextNonce);
  return nextNonce;
}

function enqueueSessionWrite(sessionKey: string, task: () => Promise<void>): Promise<void> {
  const prev = sessionWriteQueues.get(sessionKey) || Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(() => task())
    .catch(() => undefined);
  sessionWriteQueues.set(sessionKey, next);
  return next;
}

/**
 * Lưu tức thì 1 tệp âm thanh lẻ (câu thoại vừa render hoặc bản Master) vào IndexedDB + RAM cache
 * để kể cả khi người dùng bấm F5 ngay lập tức sau khi tạo xong cũng không bị mất tệp.
 */
export async function saveSinglePhonicAudioBlob(params: {
  channelId: string;
  itemId: string;
  blobKey: string;
  bytes: Uint8Array;
  mimeType?: string;
  signature: string;
}): Promise<void> {
  if (!params.channelId || !params.itemId || !params.blobKey || params.bytes.byteLength === 0) {
    return;
  }
  const sessionKey = buildPhonicSessionKey(params.channelId, params.itemId);
  allocateSessionWriteNonce(sessionKey);
  const record: PersistedPhonicAudioBlobRecord = {
    blobKey: params.blobKey,
    sessionKey,
    mimeType: params.mimeType || 'audio/wav',
    bytes: new Uint8Array(params.bytes),
    signature: params.signature,
    updatedAt: new Date().toISOString()
  };
  memoryBlobs.set(record.blobKey, record);

  await enqueueSessionWrite(sessionKey, async () => {
    try {
      await getBackend().putBlob(record);
      persistedBlobSignatures.set(record.blobKey, record.signature);
    } catch {
      // ignore storage errors
    }
  });
}

/**
 * Lưu toàn bộ phiên Phonic Studio cho `(channelId, itemId)` vào IndexedDB + bộ đệm RAM.
 * Ghi tuần tự theo từng sessionKey để không bao giờ xảy ra xung đột khi render hàng loạt,
 * chỉ ghi các binary WAV mới/thay đổi và tự dọn các blob mồ côi khi không có lệnh ghi mới hơn.
 */
export async function savePhonicSession(input: PhonicSessionSnapshotInput): Promise<void> {
  if (!input.channelId || !input.itemId) return;
  const sessionKey = buildPhonicSessionKey(input.channelId, input.itemId);
  // Cấp số thứ tự đồng bộ TRƯỚC mọi `await` để một lệnh lưu cũ đang đọc arrayBuffer()
  // không bao giờ ghi đè hoặc dọn nhầm tệp âm thanh mới hơn vừa lưu tức thì.
  const myNonce = allocateSessionWriteNonce(sessionKey);
  const { record, blobsToSave, activeBlobKeys } = await serializePhonicSessionForStorage(input);

  // 1. Cập nhật RAM mirror tức thì (chuyển tab qua lại phục hồi 0ms) nếu đây vẫn là phiên bản mới nhất
  if (sessionWriteNonces.get(sessionKey) === myNonce) {
    memorySessions.set(record.sessionKey, record);
  }
  for (const blobRec of blobsToSave) {
    if (!memoryBlobs.has(blobRec.blobKey) || sessionWriteNonces.get(sessionKey) === myNonce) {
      memoryBlobs.set(blobRec.blobKey, blobRec);
    }
  }

  await enqueueSessionWrite(sessionKey, async () => {
    const backend = getBackend();

    // 2. Ghi các blob mới hoặc có signature thay đổi xuống IndexedDB
    for (const blobRec of blobsToSave) {
      if (persistedBlobSignatures.get(blobRec.blobKey) === blobRec.signature) {
        continue;
      }
      try {
        await backend.putBlob(blobRec);
        persistedBlobSignatures.set(blobRec.blobKey, blobRec.signature);
      } catch {
        // ignore individual blob write error
      }
    }

    // 3. Nếu đã có lệnh ghi mới hơn đang chờ phía sau thì không ghi đè metadata cũ hoặc dọn blob
    if (sessionWriteNonces.get(sessionKey) !== myNonce) {
      return;
    }

    // 4. Ghi metadata phiên
    try {
      await backend.putSession(record);
    } catch {
      // ignore
    }

    // 5. Dọn các blob mồ côi của session này (chỉ chạy nếu chưa có lệnh ghi mới hơn)
    if (sessionWriteNonces.get(sessionKey) !== myNonce) {
      return;
    }
    const orphanKeys: string[] = [];
    for (const [blobKey, blobRec] of memoryBlobs.entries()) {
      if (blobRec.sessionKey === record.sessionKey && !activeBlobKeys.has(blobKey)) {
        orphanKeys.push(blobKey);
      }
    }
    try {
      const existingDiskBlobs = await backend.getBlobsForSession(record.sessionKey);
      for (const row of existingDiskBlobs) {
        if (!activeBlobKeys.has(row.blobKey) && !orphanKeys.includes(row.blobKey)) {
          orphanKeys.push(row.blobKey);
        }
      }
      if (orphanKeys.length > 0 && sessionWriteNonces.get(sessionKey) === myNonce) {
        for (const k of orphanKeys) {
          memoryBlobs.delete(k);
          persistedBlobSignatures.delete(k);
        }
        await backend.deleteBlobsByKeys(orphanKeys);
      }
    } catch {
      // ignore orphan cleanup error
    }
  });
}

/**
 * Khôi phục phiên Phonic Studio cho `(channelId, itemId)` từ RAM cache (khi đổi subtab)
 * hoặc từ IndexedDB (sau khi F5 / tải lại ứng dụng).
 */
export async function loadPhonicSession(
  channelId: string,
  itemId: string,
  createObjectUrl: (blob: Blob) => string = defaultCreateObjectUrl
): Promise<HydratedPhonicSession | null> {
  if (!channelId || !itemId) return null;
  const sessionKey = buildPhonicSessionKey(channelId, itemId);

  let record = memorySessions.get(sessionKey) || null;
  const blobMap = new Map<string, PersistedPhonicAudioBlobRecord>();

  if (record) {
    for (const [k, v] of memoryBlobs.entries()) {
      if (v.sessionKey === sessionKey) {
        blobMap.set(k, v);
      }
    }
  }

  if (!record) {
    const backend = getBackend();
    try {
      record = await backend.getSession(sessionKey);
      if (!record) return null;
      memorySessions.set(sessionKey, record);

      const diskBlobs = await backend.getBlobsForSession(sessionKey);
      for (const row of diskBlobs) {
        blobMap.set(row.blobKey, row);
        memoryBlobs.set(row.blobKey, row);
        persistedBlobSignatures.set(row.blobKey, row.signature);
      }
    } catch {
      return null;
    }
  }

  return hydratePhonicSessionFromStorage(record, blobMap, createObjectUrl);
}

/**
 * Phục vụ kiểm thử tự động: xóa bộ đệm RAM để mô phỏng tải lại trình duyệt (F5)
 * trong khi giữ nguyên dữ liệu trong backend lưu trữ (IndexedDB / mock backend).
 */
export function clearPhonicSessionMemoryForTest(): void {
  memorySessions.clear();
  memoryBlobs.clear();
  persistedBlobSignatures.clear();
}

export function setPhonicStorageBackendForTest(backend: PhonicStorageBackend | null): void {
  testStorageBackendOverride = backend;
}
