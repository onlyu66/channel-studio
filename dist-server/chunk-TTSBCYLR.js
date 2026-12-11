import {
  DEFAULT_PRODUCTION_MODE,
  PRODUCTION_MODES_CONFIG
} from "./chunk-FH3T4HEY.js";

// src/utils/manifestAndSrtBuilder.ts
function measureWavDurationFromBytes(bytes) {
  if (!bytes || bytes.byteLength < 44) {
    return {
      valid: false,
      sampleRate: 24e3,
      numChannels: 1,
      bitsPerSample: 16,
      dataByteLength: 0,
      durationSec: 0
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "RIFF" && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WAVE";
  if (!riff) {
    const fallbackBytes = bytes.byteLength;
    const durationSec2 = Number((fallbackBytes / (24e3 * 2)).toFixed(3));
    return {
      valid: false,
      sampleRate: 24e3,
      numChannels: 1,
      bitsPerSample: 16,
      dataByteLength: fallbackBytes,
      durationSec: durationSec2
    };
  }
  let sampleRate = 24e3;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataByteLength = Math.max(0, bytes.byteLength - 44);
  const MAX_WAV_CHUNKS = 4096;
  let offset = 12;
  let chunksScanned = 0;
  while (offset + 8 <= bytes.byteLength && chunksScanned < MAX_WAV_CHUNKS) {
    chunksScanned += 1;
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "fmt " && offset + 24 <= bytes.byteLength) {
      numChannels = Math.max(1, view.getUint16(offset + 10, true));
      sampleRate = Math.max(8e3, view.getUint32(offset + 12, true));
      bitsPerSample = Math.max(8, view.getUint16(offset + 22, true));
    } else if (chunkId === "data") {
      dataByteLength = Math.min(chunkSize, Math.max(0, bytes.byteLength - (offset + 8)));
      break;
    }
    const nextOffset = offset + 8 + chunkSize + chunkSize % 2;
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }
  const bytesPerSec = sampleRate * numChannels * (bitsPerSample / 8);
  const durationSec = bytesPerSec > 0 ? Number((dataByteLength / bytesPerSec).toFixed(3)) : 0;
  return {
    valid: true,
    sampleRate,
    numChannels,
    bitsPerSample,
    dataByteLength,
    durationSec
  };
}
function buildWavHeader(params) {
  const sampleRate = params.sampleRate || 24e3;
  const numChannels = params.numChannels || 1;
  const bitsPerSample = params.bitsPerSample || 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataLen = Math.max(0, params.dataByteLength);
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  header.set([82, 73, 70, 70], 0);
  view.setUint32(4, 36 + dataLen, true);
  header.set([87, 65, 86, 69], 8);
  header.set([102, 109, 116, 32], 12);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  header.set([100, 97, 116, 97], 36);
  view.setUint32(40, dataLen, true);
  return header;
}
function extractPcmDataFromWav(bytes) {
  const meta = measureWavDurationFromBytes(bytes);
  if (!meta.valid) {
    return {
      pcmData: bytes,
      sampleRate: 24e3,
      numChannels: 1,
      bitsPerSample: 16
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const MAX_WAV_CHUNKS = 4096;
  let offset = 12;
  let chunksScanned = 0;
  while (offset + 8 <= bytes.byteLength && chunksScanned < MAX_WAV_CHUNKS) {
    chunksScanned += 1;
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === "data") {
      const start = offset + 8;
      const end = Math.min(bytes.byteLength, start + chunkSize);
      return {
        pcmData: bytes.subarray(start, end),
        sampleRate: meta.sampleRate,
        numChannels: meta.numChannels,
        bitsPerSample: meta.bitsPerSample
      };
    }
    const nextOffset = offset + 8 + chunkSize + chunkSize % 2;
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }
  return {
    pcmData: bytes.subarray(44),
    sampleRate: meta.sampleRate,
    numChannels: meta.numChannels,
    bitsPerSample: meta.bitsPerSample
  };
}
function concatenateGeminiWavBuffers(buffers, pauseMsBetweenChunks = 180) {
  if (!buffers || buffers.length === 0) {
    const emptyHeader = buildWavHeader({ dataByteLength: 0 });
    return { wavBytes: emptyHeader, durationSec: 0, sampleRate: 24e3 };
  }
  const extracted = buffers.map((b) => extractPcmDataFromWav(b));
  const sampleRate = extracted[0]?.sampleRate || 24e3;
  const numChannels = extracted[0]?.numChannels || 1;
  const bitsPerSample = extracted[0]?.bitsPerSample || 16;
  const bytesPerSampleFrame = numChannels * (bitsPerSample / 8);
  const pauseFrames = Math.max(0, Math.round(sampleRate * pauseMsBetweenChunks / 1e3));
  const pauseByteLen = pauseFrames * bytesPerSampleFrame;
  const totalPcmLen = extracted.reduce((acc, item) => acc + item.pcmData.byteLength, 0) + Math.max(0, extracted.length - 1) * pauseByteLen;
  const header = buildWavHeader({
    dataByteLength: totalPcmLen,
    sampleRate,
    numChannels,
    bitsPerSample
  });
  const combined = new Uint8Array(44 + totalPcmLen);
  combined.set(header, 0);
  let writeOffset = 44;
  extracted.forEach((item, idx) => {
    combined.set(item.pcmData, writeOffset);
    writeOffset += item.pcmData.byteLength;
    if (idx < extracted.length - 1 && pauseByteLen > 0) {
      writeOffset += pauseByteLen;
    }
  });
  const bytesPerSec = sampleRate * bytesPerSampleFrame;
  const durationSec = bytesPerSec > 0 ? Number((totalPcmLen / bytesPerSec).toFixed(3)) : 0;
  return {
    wavBytes: combined,
    durationSec,
    sampleRate
  };
}
function formatSrtTimestamp(sec) {
  const safe = Math.max(0, sec);
  const totalMs = Math.round(safe * 1e3);
  const hours = Math.floor(totalMs / 36e5);
  const minutes = Math.floor(totalMs % 36e5 / 6e4);
  const seconds = Math.floor(totalMs % 6e4 / 1e3);
  const millis = totalMs % 1e3;
  const pad2 = (n) => String(n).padStart(2, "0");
  const pad3 = (n) => String(n).padStart(3, "0");
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(millis)}`;
}
function buildSrtFromSceneTimings(params) {
  const rawScenes = params.scenes && params.scenes.length > 0 ? params.scenes : [{ scene: 1, durationSec: 6, captionVi: "N\u1ED9i dung ch\xEDnh", spokenLineVi: "" }];
  const plannedTotal = rawScenes.reduce((sum, s) => sum + Math.max(1, Number(s.durationSec) || 5), 0);
  const masterDur = typeof params.masterVoiceoverDurationSec === "number" && params.masterVoiceoverDurationSec > 1 ? params.masterVoiceoverDurationSec : plannedTotal;
  const scaleFactor = plannedTotal > 0 ? masterDur / plannedTotal : 1;
  let cursorSec = 0;
  const segments = rawScenes.map((s, idx) => {
    const rawDur = Math.max(1, Number(s.durationSec) || 5);
    const scaledDur = idx === rawScenes.length - 1 ? Math.max(0.8, Number((masterDur - cursorSec).toFixed(2))) : Math.max(0.8, Number((rawDur * scaleFactor).toFixed(2)));
    const startSec = Number(cursorSec.toFixed(2));
    const endSec = Number((cursorSec + scaledDur).toFixed(2));
    cursorSec = endSec;
    return {
      scene: s.scene || idx + 1,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(2)),
      captionVi: String(s.captionVi || s.spokenLineVi || `C\u1EA3nh ${idx + 1}`).trim(),
      spokenLineVi: s.spokenLineVi
    };
  });
  const srtBlocks = segments.map((seg, idx) => {
    const startStr = formatSrtTimestamp(seg.startSec);
    const endStr = formatSrtTimestamp(seg.endSec);
    return `${idx + 1}
${startStr} --> ${endStr}
${seg.captionVi}`;
  });
  return {
    segments,
    srtContent: srtBlocks.join("\n\n") + "\n",
    totalDurationSec: Number(cursorSec.toFixed(2))
  };
}
function resolveSceneMediaAssetForTimeline(params) {
  const { assets, sceneNumber, fallbackCoverForScene1 = true } = params;
  if (!assets || assets.length === 0) return null;
  const sc = Math.max(1, Number(sceneNumber) || 1);
  const videoSlotKey = `scene_${sc}_video`;
  const imageSlotKey = `scene_${sc}_image`;
  const belongsToScene = (a) => {
    if (a.slotKey === videoSlotKey || a.slotKey === imageSlotKey) return true;
    if (typeof a.sceneNumber === "number" && a.sceneNumber === sc) return true;
    return false;
  };
  const matchedVideo = assets.find((a) => a.kind === "video" && belongsToScene(a));
  if (matchedVideo) return matchedVideo;
  const matchedImage = assets.find((a) => a.kind === "image" && belongsToScene(a));
  if (matchedImage) return matchedImage;
  if (sc === 1 && fallbackCoverForScene1) {
    const coverAsset = assets.find((a) => a.slotKey === "cover_image" && a.kind === "image");
    if (coverAsset) return coverAsset;
  }
  return null;
}
function buildAssemblyManifestJson(params) {
  const voiceAsset = params.assets.find((a) => a.kind === "audio" && a.slotKey.includes("voice")) || null;
  const musicAsset = params.assets.find((a) => a.kind === "audio" && a.slotKey.includes("music")) || null;
  const visualScenes = params.segments.map((seg, idx) => {
    const chosen = resolveSceneMediaAssetForTimeline({
      assets: params.assets,
      sceneNumber: seg.scene,
      fallbackCoverForScene1: false
    });
    const cut = params.editPlan?.cuts.find((c) => c.scene === seg.scene) || params.editPlan?.cuts[idx] || null;
    return {
      scene: seg.scene,
      startSec: seg.startSec,
      endSec: seg.endSec,
      durationSec: seg.durationSec,
      captionVi: cut?.overlayCaptionVi || seg.captionVi,
      assetId: chosen?.id || null,
      driveFileId: chosen?.driveFileId || null,
      fileName: chosen?.fileName || null,
      kind: chosen ? chosen.kind : "missing",
      fitMode: chosen?.fitMode || "blurred_pad",
      ...cut ? {
        cameraEffect: cut.cameraEffect,
        zoomIntensity: cut.zoomIntensity,
        transitionIn: cut.transitionIn,
        transitionDurationSec: cut.transitionDurationSec,
        captionPosition: cut.captionPosition
      } : {}
    };
  });
  const masterDurationSec = params.segments.length > 0 ? params.segments[params.segments.length - 1].endSec : voiceAsset?.durationSec || 0;
  return {
    schemaVersion: 3,
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
    channelId: params.channelId,
    itemId: params.itemId,
    topic: params.topic,
    productionMode: params.productionMode,
    aspectRatio: params.aspectRatio,
    masterDurationSec,
    autoDuckingMusicGain: params.autoDuckingMusicGain ?? 0.18,
    ...params.editPlan ? {
      videoEditorPlan: {
        targetFps: params.editPlan.targetFps,
        resolutionPreset: params.editPlan.resolutionPreset,
        silenceTrimMs: params.editPlan.silenceTrimMs,
        captionStyling: params.editPlan.captionStyling
      }
    } : {},
    tracks: {
      visualScenes,
      voiceover: {
        assetId: voiceAsset?.id || null,
        driveFileId: voiceAsset?.driveFileId || null,
        fileName: voiceAsset?.fileName || null,
        durationSec: voiceAsset?.durationSec || null
      },
      backgroundMusic: {
        assetId: musicAsset?.id || null,
        driveFileId: musicAsset?.driveFileId || null,
        fileName: musicAsset?.fileName || null,
        duckingGain: params.autoDuckingMusicGain ?? 0.18
      }
    }
  };
}

// src/server/budgetLedger.ts
var adminFirestoreInstance = null;
var adminInitAttempted = false;
var activeBackend = "memory_fallback";
var memoryBudgetConfigs = /* @__PURE__ */ new Map();
var memoryChannelLedgers = /* @__PURE__ */ new Map();
var memoryAccountLedgers = /* @__PURE__ */ new Map();
var memorySystemLedgers = /* @__PURE__ */ new Map();
var memoryMediaJobs = /* @__PURE__ */ new Map();
var memoryTransactionQueue = Promise.resolve();
function runInMemoryTransaction(fn) {
  const next = memoryTransactionQueue.then(() => fn());
  memoryTransactionQueue = next.catch(() => void 0);
  return next;
}
async function getAdminFirestoreIfAvailable() {
  if (adminInitAttempted) {
    return adminFirestoreInstance;
  }
  adminInitAttempted = true;
  const hasCredentials = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.K_SERVICE
  );
  if (!hasCredentials) {
    activeBackend = "memory_fallback";
    return null;
  }
  try {
    const adminApp = await import("firebase-admin/app");
    const adminFirestore = await import("firebase-admin/firestore");
    let app;
    if (adminApp.getApps().length === 0) {
      if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        const certObj = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        app = adminApp.initializeApp({
          credential: adminApp.cert(certObj)
        });
      } else {
        app = adminApp.initializeApp();
      }
    } else {
      app = adminApp.getApp();
    }
    let databaseId = process.env.FIRESTORE_DATABASE_ID || "(default)";
    try {
      const fs = await import("fs");
      const path = await import("path");
      const cfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
        if (parsed.firestoreDatabaseId) {
          databaseId = String(parsed.firestoreDatabaseId);
        }
      }
    } catch {
    }
    const db = databaseId && databaseId !== "(default)" ? adminFirestore.getFirestore(app, databaseId) : adminFirestore.getFirestore(app);
    adminFirestoreInstance = db;
    activeBackend = "admin_sdk";
    return db;
  } catch {
    activeBackend = "memory_fallback";
    adminFirestoreInstance = null;
    return null;
  }
}
function getCurrentMonthIdVN(now = /* @__PURE__ */ new Date()) {
  const vnTime = new Date(now.getTime() + 7 * 3600 * 1e3);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
function getCurrentDateIdVN(now = /* @__PURE__ */ new Date()) {
  const vnTime = new Date(now.getTime() + 7 * 3600 * 1e3);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, "0");
  const d = String(vnTime.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function createDefaultChannelBudgetConfig(ownerId, channelId) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  return {
    id: "current",
    ownerId,
    channelId,
    productionMode: DEFAULT_PRODUCTION_MODE,
    allowHighRes: false,
    allowPremiumTts: false,
    monthlyBudgetCapUsd: Number(process.env.DEFAULT_CHANNEL_MONTHLY_CAP_USD) || 15,
    singleVideoCapUsd: Number(process.env.DEFAULT_SINGLE_VIDEO_CAP_USD) || 2.5,
    dailyBudgetCapUsd: Number(process.env.DEFAULT_DAILY_CAP_USD) || 5,
    effectiveFrom: nowIso,
    updatedAt: nowIso
  };
}
function createDefaultChannelUsageLedger(ownerId, channelId, monthId = getCurrentMonthIdVN()) {
  return {
    id: monthId,
    ownerId,
    channelId,
    monthId,
    reservedUsd: 0,
    spentUsd: 0,
    byMediaKindUsd: {
      text: 0,
      image: 0,
      voice: 0,
      music: 0,
      video: 0
    },
    itemSpentUsdMap: {},
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function createDefaultAccountLedger(ownerId, monthId = getCurrentMonthIdVN()) {
  return {
    id: monthId,
    ownerId,
    monthId,
    accountMonthlyCapUsd: Number(process.env.ACCOUNT_MONTHLY_HARD_CAP_USD) || 50,
    reservedUsd: 0,
    spentUsd: 0,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function createDefaultSystemAppLedger(dateId = getCurrentDateIdVN()) {
  return {
    id: dateId,
    dateId,
    appDailyCapUsd: Number(process.env.APP_DAILY_HARD_CAP_USD) || 25,
    reservedUsd: 0,
    spentUsd: 0,
    circuitBreakerTripped: false,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function getChannelBudgetConfigServer(ownerId, channelId) {
  const key = `${ownerId}:${channelId}`;
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const snap = await db.doc(`users/${ownerId}/channels/${channelId}/budgetConfig/current`).get();
      if (snap.exists) {
        const data = snap.data();
        const def = createDefaultChannelBudgetConfig(ownerId, channelId);
        const merged = {
          ...def,
          ...data,
          id: "current",
          ownerId,
          channelId
        };
        memoryBudgetConfigs.set(key, merged);
        return merged;
      }
    } catch {
    }
  }
  const existing = memoryBudgetConfigs.get(key);
  if (existing) return existing;
  const created = createDefaultChannelBudgetConfig(ownerId, channelId);
  memoryBudgetConfigs.set(key, created);
  return created;
}
async function saveChannelBudgetConfigServer(ownerId, channelId, patch) {
  const current = await getChannelBudgetConfigServer(ownerId, channelId);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const modeChanged = patch.productionMode !== void 0 && patch.productionMode !== current.productionMode;
  const updated = {
    ...current,
    ...patch.productionMode !== void 0 ? { productionMode: patch.productionMode } : {},
    ...patch.allowHighRes !== void 0 ? { allowHighRes: Boolean(patch.allowHighRes) } : {},
    ...patch.allowPremiumTts !== void 0 ? { allowPremiumTts: Boolean(patch.allowPremiumTts) } : {},
    ...typeof patch.monthlyBudgetCapUsd === "number" ? { monthlyBudgetCapUsd: Math.max(0, patch.monthlyBudgetCapUsd) } : {},
    ...typeof patch.singleVideoCapUsd === "number" ? { singleVideoCapUsd: Math.max(0, patch.singleVideoCapUsd) } : {},
    ...typeof patch.dailyBudgetCapUsd === "number" ? { dailyBudgetCapUsd: Math.max(0, patch.dailyBudgetCapUsd) } : {},
    effectiveFrom: modeChanged ? nowIso : current.effectiveFrom,
    updatedAt: nowIso
  };
  const key = `${ownerId}:${channelId}`;
  memoryBudgetConfigs.set(key, updated);
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      await db.doc(`users/${ownerId}/channels/${channelId}/budgetConfig/current`).set(updated, { merge: true });
    } catch {
    }
  }
  return updated;
}
async function getChannelBudgetSummaryServer(ownerId, channelId) {
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  const config = await getChannelBudgetConfigServer(ownerId, channelId);
  const chKey = `${ownerId}:${channelId}:${monthId}`;
  const accKey = `${ownerId}:${monthId}`;
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const [chSnap, accSnap, sysSnap] = await Promise.all([
        db.doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`).get(),
        db.doc(`users/${ownerId}/accountBudgets/${monthId}`).get(),
        db.doc(`system/appBudget_${dateId}`).get()
      ]);
      const chLedger = chSnap.exists ? {
        ...createDefaultChannelUsageLedger(ownerId, channelId, monthId),
        ...chSnap.data()
      } : memoryChannelLedgers.get(chKey) || createDefaultChannelUsageLedger(ownerId, channelId, monthId);
      const accLedger = accSnap.exists ? {
        ...createDefaultAccountLedger(ownerId, monthId),
        ...accSnap.data()
      } : memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
      const sysLedger = sysSnap.exists ? {
        ...createDefaultSystemAppLedger(dateId),
        ...sysSnap.data()
      } : memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);
      return {
        config,
        channelLedger: chLedger,
        accountLedger: accLedger,
        systemLedger: sysLedger,
        backend: activeBackend
      };
    } catch {
    }
  }
  const channelLedger = memoryChannelLedgers.get(chKey) || createDefaultChannelUsageLedger(ownerId, channelId, monthId);
  const accountLedger = memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
  const systemLedger = memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);
  return {
    config,
    channelLedger,
    accountLedger,
    systemLedger,
    backend: activeBackend
  };
}
async function reserveBudgetTransactional(params) {
  const { ownerId, channelId, itemId, estimatedUsd } = params;
  const amount = Math.max(0, Number(estimatedUsd.toFixed(6)));
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  const reservationId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const config = await getChannelBudgetConfigServer(ownerId, channelId);
  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;
    const chLedger = memoryChannelLedgers.get(chKey) || createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger = memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger = memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);
    const currentItemSpent = chLedger.itemSpentUsdMap[itemId] || 0;
    if (config.singleVideoCapUsd > 0 && currentItemSpent + amount > config.singleVideoCapUsd + 1e-6) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: "single_video",
        reasonVi: `V\u01B0\u1EE3t tr\u1EA7n chi ph\xED cho 1 video ($${(currentItemSpent + amount).toFixed(
          4
        )} > $${config.singleVideoCapUsd.toFixed(
          2
        )}). B\u1EA1n c\xF3 th\u1EC3 t\u1EA1o mi\u1EC5n ph\xED b\u1EB1ng Google AI Pro (Gemini Web / Google Flow) r\u1ED3i k\xE9o th\u1EA3 v\xE0o \u1EE9ng d\u1EE5ng.`,
        channelLedger: chLedger
      };
    }
    if (config.monthlyBudgetCapUsd > 0 && chLedger.spentUsd + chLedger.reservedUsd + amount > config.monthlyBudgetCapUsd + 1e-6) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: "channel_monthly",
        reasonVi: `V\u01B0\u1EE3t ng\xE2n s\xE1ch th\xE1ng c\u1EE7a k\xEAnh ($${(chLedger.spentUsd + chLedger.reservedUsd + amount).toFixed(4)} > $${config.monthlyBudgetCapUsd.toFixed(
          2
        )}). H\xE3y chuy\u1EC3n sang ch\u1EBF \u0111\u1ED9 "T\u1EADn d\u1EE5ng 100% G\xF3i Google AI Pro ($0 ph\xED Media API)" ho\u1EB7c n\xE2ng h\u1EA1n m\u1EE9c k\xEAnh.`,
        channelLedger: chLedger
      };
    }
    if (accLedger.accountMonthlyCapUsd > 0 && accLedger.spentUsd + accLedger.reservedUsd + amount > accLedger.accountMonthlyCapUsd + 1e-6) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: "account_monthly",
        reasonVi: `V\u01B0\u1EE3t tr\u1EA7n ng\xE2n s\xE1ch th\xE1ng c\u1EE7a to\xE0n t\xE0i kho\u1EA3n ($${accLedger.accountMonthlyCapUsd.toFixed(
          2
        )}).`,
        channelLedger: chLedger
      };
    }
    if (sysLedger.circuitBreakerTripped || sysLedger.appDailyCapUsd > 0 && sysLedger.spentUsd + sysLedger.reservedUsd + amount > sysLedger.appDailyCapUsd + 1e-6) {
      sysLedger.circuitBreakerTripped = true;
      memorySystemLedgers.set(dateId, sysLedger);
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: "app_daily",
        reasonVi: `C\u1EA7u ch\xEC b\u1EA3o v\u1EC7 ng\xE2n s\xE1ch ng\xE0y c\u1EE7a to\xE0n h\u1EC7 th\u1ED1ng ($${sysLedger.appDailyCapUsd.toFixed(
          2
        )}/ng\xE0y) \u0111\xE3 k\xEDch ho\u1EA1t. Vui l\xF2ng s\u1EED d\u1EE5ng lu\u1ED3ng Google AI Pro Th\u1EE7 c\xF4ng.`,
        channelLedger: chLedger
      };
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    chLedger.reservedUsd = Number((chLedger.reservedUsd + amount).toFixed(6));
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);
    accLedger.reservedUsd = Number((accLedger.reservedUsd + amount).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);
    sysLedger.reservedUsd = Number((sysLedger.reservedUsd + amount).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);
    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db.doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`).set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
      }
    }
    return {
      allowed: true,
      reservationId,
      reservedUsd: amount,
      channelLedger: { ...chLedger }
    };
  });
}
async function settleBudgetTransactional(params) {
  const { ownerId, channelId, itemId, mediaKind, reservedUsd, actualUsd } = params;
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;
    const chLedger = memoryChannelLedgers.get(chKey) || createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger = memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger = memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);
    const safeReserved = Math.max(0, reservedUsd);
    const safeActual = Math.max(0, actualUsd);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    chLedger.reservedUsd = Number(Math.max(0, chLedger.reservedUsd - safeReserved).toFixed(6));
    chLedger.spentUsd = Number((chLedger.spentUsd + safeActual).toFixed(6));
    chLedger.byMediaKindUsd[mediaKind] = Number(
      ((chLedger.byMediaKindUsd[mediaKind] || 0) + safeActual).toFixed(6)
    );
    chLedger.itemSpentUsdMap[itemId] = Number(
      ((chLedger.itemSpentUsdMap[itemId] || 0) + safeActual).toFixed(6)
    );
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);
    accLedger.reservedUsd = Number(Math.max(0, accLedger.reservedUsd - safeReserved).toFixed(6));
    accLedger.spentUsd = Number((accLedger.spentUsd + safeActual).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);
    sysLedger.reservedUsd = Number(Math.max(0, sysLedger.reservedUsd - safeReserved).toFixed(6));
    sysLedger.spentUsd = Number((sysLedger.spentUsd + safeActual).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);
    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db.doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`).set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
      }
    }
    return { ...chLedger };
  });
}
async function releaseBudgetTransactional(params) {
  const { ownerId, channelId, reservedUsd } = params;
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;
    const chLedger = memoryChannelLedgers.get(chKey) || createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger = memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger = memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);
    const safeReserved = Math.max(0, reservedUsd);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    chLedger.reservedUsd = Number(Math.max(0, chLedger.reservedUsd - safeReserved).toFixed(6));
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);
    accLedger.reservedUsd = Number(Math.max(0, accLedger.reservedUsd - safeReserved).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);
    sysLedger.reservedUsd = Number(Math.max(0, sysLedger.reservedUsd - safeReserved).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);
    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db.doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`).set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
      }
    }
    return { ...chLedger };
  });
}
async function saveMediaJobServer(job) {
  memoryMediaJobs.set(job.id, job);
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      await db.doc(`users/${job.ownerId}/channels/${job.channelId}/mediaJobs/${job.id}`).set(job, { merge: true });
    } catch {
    }
  }
  return job;
}
async function getMediaJobServer(ownerId, channelId, jobId) {
  const cached = memoryMediaJobs.get(jobId);
  if (cached && cached.ownerId === ownerId) return cached;
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const snap = await db.doc(`users/${ownerId}/channels/${channelId}/mediaJobs/${jobId}`).get();
      if (snap.exists) {
        const job = snap.data();
        memoryMediaJobs.set(job.id, job);
        return job;
      }
    } catch {
    }
  }
  return null;
}
async function listChannelMediaJobsServer(ownerId, channelId, itemId) {
  const list = [];
  for (const job of memoryMediaJobs.values()) {
    if (job.ownerId === ownerId && job.channelId === channelId && (!itemId || job.itemId === itemId)) {
      list.push(job);
    }
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// src/server/modeGate.ts
async function evaluateModeGateServer(input) {
  const budgetConfig = await getChannelBudgetConfigServer(input.ownerId, input.channelId);
  const modeId = budgetConfig.productionMode && PRODUCTION_MODES_CONFIG[budgetConfig.productionMode] ? budgetConfig.productionMode : "manual_all";
  const rules = PRODUCTION_MODES_CONFIG[modeId];
  const pathForKind = rules.paths[input.mediaKind];
  if (pathForKind === "manual") {
    return {
      allowed: false,
      httpStatus: 403,
      productionMode: modeId,
      modeRules: rules,
      budgetConfig,
      effectiveResolution: rules.defaultVideoResolution,
      effectiveDurationSec: Math.min(input.requestedDurationSec || 6, rules.maxClipDurationSec),
      effectiveTtsModel: rules.defaultTtsModel,
      errorCode: "MANUAL_MODE_ONLY",
      reasonVi: `K\xEAnh \u0111ang \u1EDF ch\u1EBF \u0111\u1ED9 "${rules.nameVi}": h\u1EA1ng m\u1EE5c "${input.mediaKind.toUpperCase()}" \u0111\u01B0\u1EE3c c\u1EA5u h\xECnh d\xF9ng g\xF3i Google AI Pro Th\u1EE7 c\xF4ng ($0 ph\xED API). H\xE3y b\u1EA5m "Sao ch\xE9p Prompt" v\xE0 m\u1EDF Gemini Web / Google Flow / Google Whisk, ho\u1EB7c \u0111\u1ED5i Ch\u1EBF \u0111\u1ED9 S\u1EA3n xu\u1EA5t n\u1EBFu mu\u1ED1n g\u1ECDi API.`
    };
  }
  let effectiveResolution = input.requestedResolution || rules.defaultVideoResolution;
  const effectiveDurationSec = Math.max(
    2,
    Math.min(input.requestedDurationSec || 6, rules.maxClipDurationSec)
  );
  let effectiveTtsModel = input.requestedTtsModel || rules.defaultTtsModel;
  if (input.mediaKind === "voice") {
    if (effectiveTtsModel === "gemini-3.8-flash-tts" && !rules.allowPremiumTts && !budgetConfig.allowPremiumTts) {
      effectiveTtsModel = "gemini-3.8-flash-lite-tts";
    }
  }
  if (input.mediaKind === "video") {
    if (effectiveResolution === "1080p" && (!rules.allowHighResVideo || !budgetConfig.allowHighRes)) {
      return {
        allowed: false,
        httpStatus: 422,
        productionMode: modeId,
        modeRules: rules,
        budgetConfig,
        effectiveResolution: "720p",
        effectiveDurationSec,
        effectiveTtsModel,
        errorCode: "HIGH_RES_LOCKED",
        reasonVi: `Ch\u1EBF \u0111\u1ED9 "${rules.nameVi}" hi\u1EC7n kh\xF3a \u0111\u1ED9 ph\xE2n gi\u1EA3i 1080p \u0111\u1EC3 b\u1EA3o v\u1EC7 ng\xE2n s\xE1ch. Vui l\xF2ng ch\u1ECDn 360p/720p ho\u1EB7c b\u1EADt c\u1EDD cho ph\xE9p 1080p trong c\u1EA5u h\xECnh k\xEAnh.`
      };
    }
    const allJobs = await listChannelMediaJobsServer(input.ownerId, input.channelId, input.itemId);
    const effectiveFromMs = Date.parse(budgetConfig.effectiveFrom) || 0;
    const validSceneVideoJobs = allJobs.filter(
      (j) => j.mediaKind === "video" && j.sceneNumber === (input.sceneNumber ?? null) && j.status === "completed" && (Date.parse(j.createdAt) || 0) >= effectiveFromMs
    );
    if (rules.requireDraft360pBefore720p && effectiveResolution === "720p") {
      const has360Draft = Boolean(input.hasApproved360pDraftForScene) || validSceneVideoJobs.some((j) => j.resolution === "360p");
      if (!has360Draft) {
        return {
          allowed: false,
          httpStatus: 422,
          productionMode: modeId,
          modeRules: rules,
          budgetConfig,
          effectiveResolution: "360p",
          effectiveDurationSec,
          effectiveTtsModel,
          errorCode: "DRAFT_360P_REQUIRED_FIRST",
          reasonVi: `Ch\u1EBF \u0111\u1ED9 "${rules.nameVi}" y\xEAu c\u1EA7u t\u1EA1o b\u1EA3n nh\xE1p 360p (r\u1EBB h\u01A1n 3 l\u1EA7n) cho C\u1EA3nh ${input.sceneNumber ?? 1} tr\u01B0\u1EDBc khi n\xE2ng l\xEAn 720p.`
        };
      }
    }
    if (rules.maxVideoRevisionsPerScene > 0 && validSceneVideoJobs.length >= rules.maxVideoRevisionsPerScene) {
      return {
        allowed: false,
        httpStatus: 422,
        productionMode: modeId,
        modeRules: rules,
        budgetConfig,
        effectiveResolution,
        effectiveDurationSec,
        effectiveTtsModel,
        errorCode: "REVISION_LIMIT_EXCEEDED",
        reasonVi: `\u0110\xE3 \u0111\u1EA1t gi\u1EDBi h\u1EA1n t\u1ED1i \u0111a ${rules.maxVideoRevisionsPerScene} l\u01B0\u1EE3t t\u1EA1o/s\u1EEDa video API cho C\u1EA3nh ${input.sceneNumber ?? 1} trong ch\u1EBF \u0111\u1ED9 "${rules.nameVi}". B\u1EA1n c\xF3 th\u1EC3 t\u1EA1o th\xEAm kh\xF4ng gi\u1EDBi h\u1EA1n b\u1EB1ng Google Flow r\u1ED3i k\xE9o th\u1EA3 v\xE0o \u1EE9ng d\u1EE5ng.`
      };
    }
  }
  return {
    allowed: true,
    httpStatus: 200,
    productionMode: modeId,
    modeRules: rules,
    budgetConfig,
    effectiveResolution,
    effectiveDurationSec,
    effectiveTtsModel
  };
}

export {
  measureWavDurationFromBytes,
  buildWavHeader,
  concatenateGeminiWavBuffers,
  formatSrtTimestamp,
  buildSrtFromSceneTimings,
  buildAssemblyManifestJson,
  getChannelBudgetConfigServer,
  saveChannelBudgetConfigServer,
  getChannelBudgetSummaryServer,
  reserveBudgetTransactional,
  settleBudgetTransactional,
  releaseBudgetTransactional,
  saveMediaJobServer,
  getMediaJobServer,
  listChannelMediaJobsServer,
  evaluateModeGateServer
};
