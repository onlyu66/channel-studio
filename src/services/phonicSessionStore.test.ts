import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLineBlobKey,
  buildPhonicSessionKey,
  clearPhonicSessionMemoryForTest,
  isRealAgentVersionUpgrade,
  loadPhonicSession,
  mergeDialogueLinesPreservingTakes,
  PersistedPhonicAudioBlobRecord,
  PersistedPhonicSessionRecord,
  PhonicSessionSnapshotInput,
  PhonicStorageBackend,
  savePhonicSession,
  saveSinglePhonicAudioBlob,
  setPhonicStorageBackendForTest
} from './phonicSessionStore';
import { DialogueLineItem, StitchedDialogueMaster } from '../utils/phonicDialogueStudio';
import { DEFAULT_DUAL_SPEAKER_CONFIG, PhonicAudioTake } from '../utils/phonicStudioEngine';

function createInMemoryDiskBackend(): {
  backend: PhonicStorageBackend;
  sessions: Map<string, PersistedPhonicSessionRecord>;
  blobs: Map<string, PersistedPhonicAudioBlobRecord>;
} {
  const sessions = new Map<string, PersistedPhonicSessionRecord>();
  const blobs = new Map<string, PersistedPhonicAudioBlobRecord>();

  const backend: PhonicStorageBackend = {
    async getSession(sessionKey) {
      const row = sessions.get(sessionKey);
      return row ? JSON.parse(JSON.stringify(row)) : null;
    },
    async putSession(record) {
      sessions.set(record.sessionKey, JSON.parse(JSON.stringify(record)));
    },
    async getBlobsForSession(sessionKey) {
      const out: PersistedPhonicAudioBlobRecord[] = [];
      for (const row of blobs.values()) {
        if (row.sessionKey === sessionKey) {
          out.push({
            ...row,
            bytes: new Uint8Array(row.bytes)
          });
        }
      }
      return out;
    },
    async putBlob(record) {
      blobs.set(record.blobKey, {
        ...record,
        bytes: new Uint8Array(record.bytes)
      });
    },
    async deleteBlobsByKeys(blobKeys) {
      for (const k of blobKeys) {
        blobs.delete(k);
      }
    }
  };

  return { backend, sessions, blobs };
}

function makeFakeWavBytes(seedByte: number, length = 128): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  // RIFF header signature
  bytes[0] = 0x52;
  bytes[1] = 0x49;
  bytes[2] = 0x46;
  bytes[3] = 0x46;
  for (let i = 4; i < length; i++) {
    bytes[i] = (seedByte + i) & 0xff;
  }
  return bytes;
}

function makeBaseSnapshot(overrides?: Partial<PhonicSessionSnapshotInput>): PhonicSessionSnapshotInput {
  const wav1 = makeFakeWavBytes(11, 200);
  const wav2 = makeFakeWavBytes(22, 260);
  const masterWav = makeFakeWavBytes(99, 512);
  const bgmWav = makeFakeWavBytes(77, 300);

  const lines: DialogueLineItem[] = [
    {
      id: 'line_1',
      sceneNumber: 1,
      speakerId: 'CHAR_01',
      text: 'Chào em, anh về rồi đây!',
      styleOverride: 'Giọng ấm áp, chân thành',
      rateOffsetOverride: 0,
      pauseAfterMs: 350,
      renderState: 'ready',
      errorMessage: null,
      take: {
        blob: new Blob([wav1], { type: 'audio/wav' }),
        audioUrl: 'blob:initial-1',
        wavBytes: wav1,
        durationSec: 2.4,
        sizeBytes: wav1.byteLength,
        engineLabel: 'gemini-3.8-flash-tts',
        voiceLabel: 'Minh (Charon)',
        contentHash: 'hash_line_1',
        renderedAt: '2026-11-30T10:00:00.000Z'
      }
    },
    {
      id: 'line_2',
      sceneNumber: 1,
      speakerId: 'CHAR_02',
      text: 'Anh ăn cơm chưa?',
      styleOverride: '',
      rateOffsetOverride: 5,
      pauseAfterMs: 400,
      renderState: 'rendering', // kiểm tra chuẩn hóa trạng thái bị gián đoạn khi reload
      errorMessage: null,
      take: {
        blob: new Blob([wav2], { type: 'audio/wav' }),
        audioUrl: 'blob:initial-2',
        wavBytes: wav2,
        durationSec: 1.8,
        sizeBytes: wav2.byteLength,
        engineLabel: 'Edge Neural VI ($0)',
        voiceLabel: 'Lan (Aoede)',
        contentHash: 'hash_line_2',
        renderedAt: '2026-11-30T10:00:05.000Z'
      }
    },
    {
      id: 'line_3',
      sceneNumber: 2,
      speakerId: 'NARRATOR',
      text: 'Câu thoại chưa thu',
      styleOverride: '',
      rateOffsetOverride: 0,
      pauseAfterMs: 300,
      renderState: 'rendering', // bị gián đoạn khi chưa có take -> phải phục hồi về 'idle'
      errorMessage: null,
      take: null
    }
  ];

  const masterResult: StitchedDialogueMaster = {
    wavBytes: masterWav,
    blob: new Blob([masterWav], { type: 'audio/wav' }),
    audioUrl: 'blob:initial-master',
    sizeBytes: masterWav.byteLength,
    totalDurationSec: 4.95,
    lineCount: 2,
    timelineEntries: [
      {
        lineId: 'line_1',
        index: 1,
        sceneNumber: 1,
        speakerId: 'CHAR_01',
        speakerName: 'Minh',
        text: 'Chào em, anh về rồi đây!',
        startSec: 0,
        endSec: 2.4,
        pauseAfterMs: 350
      },
      {
        lineId: 'line_2',
        index: 2,
        sceneNumber: 1,
        speakerId: 'CHAR_02',
        speakerName: 'Lan',
        text: 'Anh ăn cơm chưa?',
        startSec: 2.75,
        endSec: 4.55,
        pauseAfterMs: 400
      }
    ],
    srtWithSpeaker: '1\n00:00:00,000 --> 00:00:02,400\nMinh: Chào em, anh về rồi đây!\n',
    srtClean: '1\n00:00:00,000 --> 00:00:02,400\nChào em, anh về rồi đây!\n',
    createdAt: '2026-11-30T10:01:00.000Z'
  };

  const takes: PhonicAudioTake[] = [
    {
      id: 'voice_master_1',
      kind: 'voiceover',
      createdAt: '2026-11-30T10:01:00.000Z',
      mode: 'dialogue',
      engineLabel: 'gemini-3.8-flash-tts · Đa nhân vật',
      voiceLabel: '2 câu theo nhân vật',
      styleSummary: 'Master',
      scriptPreview: 'Minh: Chào em...',
      durationSec: 4.95,
      estimatedDurationSec: 5,
      audioUrl: 'blob:initial-voice-take',
      blob: new Blob([masterWav], { type: 'audio/wav' }),
      sizeBytes: masterWav.byteLength
    },
    {
      id: 'bgm_1',
      kind: 'bgm',
      createdAt: '2026-11-30T10:02:00.000Z',
      mode: 'single',
      engineLabel: 'Browser Offline Synth ($0)',
      voiceLabel: 'Lo-fi ấm áp · 92 BPM',
      styleSummary: 'Warm acoustic lofi',
      scriptPreview: 'Warm · 92 BPM',
      durationSec: 15,
      estimatedDurationSec: 15,
      audioUrl: 'blob:initial-bgm-take',
      blob: new Blob([bgmWav], { type: 'audio/wav' }),
      sizeBytes: bgmWav.byteLength
    }
  ];

  return {
    channelId: 'ch_test_reload',
    itemId: 'item_day_1',
    sourceSyncKey: 'item_day_1|scr_1|1|vid_1|1|img_1|1',
    ttsMode: 'dialogue',
    voiceEngine: 'gemini',
    bgmEngine: 'browser-synth',
    selectedTtsModel: 'gemini-3.8-flash-tts',
    selectedMusicModel: '',
    selectedBgmGroove: 'auto',
    dialogueSourceLabel: 'Agent 6b',
    dialogueLines: lines,
    masterResult,
    masterSnapshotKey: 'sig_master_1',
    includeSpeakerInSrt: false,
    applyDuckingToBgm: true,
    showJsonEditor: true,
    takes,
    activeVoiceTakeId: 'voice_master_1',
    activeBgmTakeId: 'bgm_1',
    voicePayload: {
      voice_preset: 'Charon',
      speaking_style_prompt: 'Giọng nam trầm ấm',
      clean_text_vi: 'Chào em, anh về rồi đây!',
      estimated_duration_sec: 15
    },
    bgmPayload: {
      lyria_prompt_en: 'Warm acoustic lofi guitar',
      bpm: 92,
      mood: 'warm',
      ducking_gain: 0.25
    },
    dualConfig: DEFAULT_DUAL_SPEAKER_CONFIG,
    ...overrides
  };
}

test('phonicSessionStore: lưu và khôi phục trọn vẹn giọng thoại từng câu, Master + SRT và BGM sau khi mô phỏng F5 reload', async () => {
  const { backend, blobs } = createInMemoryDiskBackend();
  setPhonicStorageBackendForTest(backend);
  clearPhonicSessionMemoryForTest();

  try {
    const snapshot = makeBaseSnapshot();
    await savePhonicSession(snapshot);

    // Xóa sạch bộ nhớ RAM giống như F5 / tải lại app hoàn toàn
    clearPhonicSessionMemoryForTest();

    let urlSeq = 0;
    const restored = await loadPhonicSession('ch_test_reload', 'item_day_1', () => {
      urlSeq += 1;
      return `blob:restored-${urlSeq}`;
    });

    assert.ok(restored, 'Phải khôi phục được phiên Phonic Studio từ bộ nhớ bền vững');
    assert.equal(restored.ttsMode, 'dialogue');
    assert.equal(restored.voiceEngine, 'gemini');
    assert.equal(restored.selectedTtsModel, 'gemini-3.8-flash-tts');
    assert.equal(restored.includeSpeakerInSrt, false);
    assert.equal(restored.applyDuckingToBgm, true);
    assert.equal(restored.showJsonEditor, true);
    assert.equal(restored.masterSnapshotKey, 'sig_master_1');
    assert.equal(restored.dialogueLines.length, 3);

    // Câu 1: giữ nguyên WAV bytes, styleOverride, hash và audioUrl mới
    const line1 = restored.dialogueLines[0];
    assert.equal(line1.renderState, 'ready');
    assert.equal(line1.styleOverride, 'Giọng ấm áp, chân thành');
    assert.ok(line1.take);
    assert.equal(line1.take.durationSec, 2.4);
    assert.equal(line1.take.contentHash, 'hash_line_1');
    assert.equal(line1.take.wavBytes.byteLength, 200);
    assert.deepEqual(Array.from(line1.take.wavBytes), Array.from(makeFakeWavBytes(11, 200)));
    assert.ok(line1.take.audioUrl.startsWith('blob:restored-'));

    // Câu 2: từng đang 'rendering' nhưng đã có take -> chuẩn hóa về 'ready'
    const line2 = restored.dialogueLines[1];
    assert.equal(line2.renderState, 'ready');
    assert.ok(line2.take);
    assert.equal(line2.take.wavBytes.byteLength, 260);

    // Câu 3: từng đang 'rendering' nhưng chưa có take -> chuẩn hóa về 'idle' (không bị kẹt spinner)
    const line3 = restored.dialogueLines[2];
    assert.equal(line3.renderState, 'idle');
    assert.equal(line3.take, null);

    // Bản Master + SRT được khôi phục đầy đủ
    assert.ok(restored.masterResult);
    assert.equal(restored.masterResult.lineCount, 2);
    assert.equal(restored.masterResult.totalDurationSec, 4.95);
    assert.equal(restored.masterResult.wavBytes.byteLength, 512);
    assert.equal(restored.masterResult.timelineEntries.length, 2);
    assert.ok(restored.masterResult.srtWithSpeaker.includes('Minh: Chào em'));

    // Takes Voiceover & BGM được khôi phục đầy đủ
    assert.equal(restored.takes.length, 2);
    assert.equal(restored.activeVoiceTakeId, 'voice_master_1');
    assert.equal(restored.activeBgmTakeId, 'bgm_1');

    // Khi xóa câu 2 và lưu lại, blob mồ côi của câu 2 phải được tự động dọn khỏi disk
    const withoutLine2 = makeBaseSnapshot({
      dialogueLines: [snapshot.dialogueLines[0], snapshot.dialogueLines[2]]
    });
    await savePhonicSession(withoutLine2);
    const sessionKey = buildPhonicSessionKey('ch_test_reload', 'item_day_1');
    assert.equal(blobs.has(buildLineBlobKey(sessionKey, 'line_2')), false);
    assert.equal(blobs.has(buildLineBlobKey(sessionKey, 'line_1')), true);

    // Kể cả khi chưa ghép Master (masterResult = null), các checkbox includeSpeakerInSrt / applyDuckingToBgm / showJsonEditor vẫn phải lưu được
    const noMasterSnap = makeBaseSnapshot({
      itemId: 'item_toggles_only',
      masterResult: null,
      masterSnapshotKey: '',
      includeSpeakerInSrt: false,
      applyDuckingToBgm: true,
      showJsonEditor: true
    });
    await savePhonicSession(noMasterSnap);
    clearPhonicSessionMemoryForTest();
    const restoredToggles = await loadPhonicSession('ch_test_reload', 'item_toggles_only');
    assert.ok(restoredToggles);
    assert.equal(restoredToggles.includeSpeakerInSrt, false);
    assert.equal(restoredToggles.applyDuckingToBgm, true);
    assert.equal(restoredToggles.showJsonEditor, true);
  } finally {
    setPhonicStorageBackendForTest(null);
    clearPhonicSessionMemoryForTest();
  }
});

test('phonicSessionStore: lưu câu thoại tức thì (saveSinglePhonicAudioBlob) không bị race với savePhonicSession', async () => {
  const { backend, blobs } = createInMemoryDiskBackend();
  setPhonicStorageBackendForTest(backend);
  clearPhonicSessionMemoryForTest();

  try {
    const snap1 = makeBaseSnapshot();
    const sessionKey = buildPhonicSessionKey(snap1.channelId, snap1.itemId);
    const line3Wav = makeFakeWavBytes(55, 180);
    const line3BlobKey = buildLineBlobKey(sessionKey, 'line_3');

    // Gọi song song savePhonicSession cũ (chưa có line_3) và saveSinglePhonicAudioBlob(line_3)
    const p1 = savePhonicSession(snap1);
    const p2 = saveSinglePhonicAudioBlob({
      channelId: snap1.channelId,
      itemId: snap1.itemId,
      blobKey: line3BlobKey,
      bytes: line3Wav,
      signature: 'hash_line_3:180'
    });
    await Promise.all([p1, p2]);

    assert.equal(
      blobs.has(line3BlobKey),
      true,
      'Blob câu thoại mới lưu tức thì không được bị lệnh lưu cũ hơn dọn nhầm'
    );
  } finally {
    setPhonicStorageBackendForTest(null);
    clearPhonicSessionMemoryForTest();
  }
});

test('isRealAgentVersionUpgrade: không coi quá trình tải bất đồng bộ none->loaded sau reload là phiên bản Agent mới', () => {
  assert.equal(
    isRealAgentVersionUpgrade(
      'item_1|none|0|none|0|none|0',
      'item_1|scr_1|1|vid_1|1|img_1|1'
    ),
    false
  );
  assert.equal(
    isRealAgentVersionUpgrade(
      'item_1|scr_1|1|vid_1|1|img_1|1',
      'item_1|scr_1|1|vid_1|1|img_1|1'
    ),
    false
  );
  assert.equal(
    isRealAgentVersionUpgrade(
      'item_1|scr_1|1|vid_1|1|img_1|1',
      'item_1|scr_1|2|vid_1|1|img_1|1'
    ),
    true
  );
  assert.equal(
    isRealAgentVersionUpgrade(
      'item_1|scr_1|1|vid_1|1|img_1|1',
      'item_1|scr_1|1|vid_2|1|img_1|1'
    ),
    true
  );
});

test('mergeDialogueLinesPreservingTakes: giữ nguyên bản thu đã render cho các câu trùng nhân vật & nội dung khi đồng bộ lại', () => {
  const existing = makeBaseSnapshot().dialogueLines;
  const fresh: DialogueLineItem[] = [
    {
      id: 'fresh_1',
      sceneNumber: 1,
      speakerId: 'CHAR_01',
      text: '  Chào em,   anh về rồi đây! ',
      styleOverride: '',
      rateOffsetOverride: 0,
      pauseAfterMs: 350,
      renderState: 'idle',
      errorMessage: null,
      take: null
    },
    {
      id: 'fresh_2',
      sceneNumber: 1,
      speakerId: 'CHAR_02',
      text: 'Nội dung câu thoại mới đã sửa',
      styleOverride: '',
      rateOffsetOverride: 0,
      pauseAfterMs: 350,
      renderState: 'idle',
      errorMessage: null,
      take: null
    }
  ];

  const merged = mergeDialogueLinesPreservingTakes(fresh, existing);
  assert.equal(merged[0].renderState, 'ready');
  assert.ok(merged[0].take, 'Câu không đổi nội dung phải giữ nguyên audio đã thu');
  assert.equal(merged[0].styleOverride, 'Giọng ấm áp, chân thành');
  assert.equal(merged[1].renderState, 'idle');
  assert.equal(merged[1].take, null, 'Câu đã đổi nội dung phải quay về trạng thái chưa thu');
});
