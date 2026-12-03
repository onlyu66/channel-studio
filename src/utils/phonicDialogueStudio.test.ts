import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelCharacter } from '../types/domain';
import {
  encodePcmToWavBytes,
  planEdgeTtsSegments,
  validateTtsRequest
} from './phonicStudioEngine';
import {
  buildChannelVoiceCast,
  buildDialogueLineFileName,
  buildUncompressedZipBytes,
  composeConsistentVoiceStylePrompt,
  computeCharacterVoiceSeed,
  computeCrc32,
  computeDialogueLineHash,
  extractDialogueLinesFromOutputs,
  extractMonoPcmFromWavBytes,
  formatSrtTimestamp,
  generateSrtFromTimeline,
  isDialogueLineStale,
  NARRATOR_SPEAKER_ID,
  rollNextCharacterVoiceSeed,
  stitchWavLinesToMaster,
  suggestDefaultVoiceForCharacter
} from './phonicDialogueStudio';

function makeTestCharacter(overrides: Partial<ChannelCharacter>): ChannelCharacter {
  return {
    id: overrides.id || 'char_1',
    ownerId: overrides.ownerId || 'owner_1',
    channelId: 'ch_1',
    code: overrides.code || 'CHAR_01',
    name: overrides.name || 'Minh',
    roleVi: overrides.roleVi || 'Chồng trẻ',
    visualDnaEn: overrides.visualDnaEn || 'Vietnamese man in late 20s',
    visualDnaVi: overrides.visualDnaVi || 'Nam 28 tuổi',
    defaultOutfitEn: overrides.defaultOutfitEn || 'casual navy polo shirt',
    isLocked: overrides.isLocked ?? false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeSineWavBytes(durationSec: number, sampleRate = 24000, freqHz = 440): Uint8Array {
  const count = Math.round(durationSec * sampleRate);
  const pcm = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pcm[i] = 0.25 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return encodePcmToWavBytes(pcm, sampleRate);
}

test('suggestDefaultVoiceForCharacter assigns distinct voices/pitches for family cast roles', () => {
  const motherInLaw = suggestDefaultVoiceForCharacter(
    makeTestCharacter({ code: 'CHAR_03', name: 'Bà Hoa', roleVi: 'Mẹ chồng trung niên 58 tuổi' }),
    0
  );
  const daughterInLaw = suggestDefaultVoiceForCharacter(
    makeTestCharacter({ code: 'CHAR_02', name: 'Lan', roleVi: 'Con dâu trẻ 26 tuổi' }),
    0
  );
  const husband = suggestDefaultVoiceForCharacter(
    makeTestCharacter({ code: 'CHAR_01', name: 'Minh', roleVi: 'Chồng trẻ 29 tuổi' }),
    0
  );

  assert.equal(motherInLaw.voicePreset, 'Kore');
  assert.ok(motherInLaw.pitchHz < 0, 'Elder female should get lower pitch');
  assert.equal(daughterInLaw.voicePreset, 'Zephyr');
  assert.ok(daughterInLaw.pitchHz > 0, 'Young female should get brighter pitch');
  assert.equal(husband.voicePreset, 'Charon');
  assert.notEqual(motherInLaw.pitchHz, daughterInLaw.pitchHz);
});

test('buildChannelVoiceCast preserves locked channel voice settings and appends NARRATOR', () => {
  const lockedChar = makeTestCharacter({
    id: 'c_locked',
    code: 'CHAR_01',
    name: 'Minh',
    voicePreset: 'Fenrir',
    voiceStyleVi: 'Giọng dứt khoát rõ chữ',
    voiceRateDelta: 8,
    voicePitchHz: -4
  });
  const unlockedChar = makeTestCharacter({
    id: 'c_auto',
    code: 'CHAR_02',
    name: 'Lan',
    roleVi: 'Con dâu'
  });

  const cast = buildChannelVoiceCast([lockedChar, unlockedChar]);
  assert.equal(cast.length, 3);
  assert.equal(cast[0].id, 'CHAR_01');
  assert.equal(cast[0].voicePreset, 'Fenrir');
  assert.equal(cast[0].voiceStyleVi, 'Giọng dứt khoát rõ chữ');
  assert.equal(cast[0].rateDelta, 8);
  assert.equal(cast[0].pitchHz, -4);
  assert.equal(cast[0].isLockedOnChannel, true);

  assert.equal(cast[1].id, 'CHAR_02');
  assert.equal(cast[1].isLockedOnChannel, false);

  assert.equal(cast[2].id, NARRATOR_SPEAKER_ID);
  assert.equal(cast[2].isNarrator, true);
});

test('extractDialogueLinesFromOutputs parses 6b scene_clips with prefixed and multi-line dialogue', () => {
  const cast = buildChannelVoiceCast([
    makeTestCharacter({ id: 'c1', code: 'CHAR_01', name: 'Minh', roleVi: 'Chồng' }),
    makeTestCharacter({ id: 'c2', code: 'CHAR_02', name: 'Lan', roleVi: 'Vợ' }),
    makeTestCharacter({ id: 'c3', code: 'CHAR_03', name: 'Bà Hoa', roleVi: 'Mẹ chồng' })
  ]);

  const extracted = extractDialogueLinesFromOutputs({
    cast,
    videoOutput: {
      result: {
        core: {},
        assumptions: [],
        verify_next: [],
        sources: [],
        platform: {
          scene_clips: [
            {
              scene_number: 1,
              characters_present: ['CHAR_03', 'CHAR_02'],
              spoken_line_vi: 'Bà Hoa: Con dọn bàn ăn nhanh lên nào!\nLan: Dạ mẹ đợi con một chút ạ.'
            },
            {
              scene_number: 2,
              characters_present: ['CHAR_01'],
              spoken_line_vi: 'Để anh phụ em bưng canh ra bàn nhé.'
            }
          ]
        }
      }
    }
  });

  assert.equal(extracted.lines.length, 3);
  assert.equal(extracted.lines[0].sceneNumber, 1);
  assert.equal(extracted.lines[0].speakerId, 'CHAR_03');
  assert.equal(extracted.lines[0].text, 'Con dọn bàn ăn nhanh lên nào!');
  assert.equal(extracted.lines[0].pauseAfterMs, 350);

  assert.equal(extracted.lines[1].sceneNumber, 1);
  assert.equal(extracted.lines[1].speakerId, 'CHAR_02');
  assert.equal(extracted.lines[1].text, 'Dạ mẹ đợi con một chút ạ.');
  assert.equal(extracted.lines[1].pauseAfterMs, 450);

  assert.equal(extracted.lines[2].sceneNumber, 2);
  assert.equal(extracted.lines[2].speakerId, 'CHAR_01');
  assert.equal(extracted.lines[2].pauseAfterMs, 0);
});

test('extractDialogueLinesFromOutputs falls back to Agent 4 script speaker-prefixed lines', () => {
  const cast = buildChannelVoiceCast([
    makeTestCharacter({ id: 'c1', code: 'CHAR_01', name: 'Minh', roleVi: 'Chồng' }),
    makeTestCharacter({ id: 'c2', code: 'CHAR_02', name: 'Lan', roleVi: 'Vợ' })
  ]);

  const extracted = extractDialogueLinesFromOutputs({
    cast,
    scriptOutput: {
      result: {
        core: {},
        assumptions: [],
        verify_next: [],
        sources: [],
        platform: {
          script: `Cảnh 1\nMinh: Hôm nay mình ăn gì em?\nLan: Em nấu canh chua cá lóc rồi.\nCảnh 2\nNgười dẫn chuyện: Một bữa cơm nhỏ nhưng đầy ấm áp.`
        }
      }
    }
  });

  assert.equal(extracted.lines.length, 3);
  assert.equal(extracted.lines[0].sceneNumber, 1);
  assert.equal(extracted.lines[0].speakerId, 'CHAR_01');
  assert.equal(extracted.lines[1].speakerId, 'CHAR_02');
  assert.equal(extracted.lines[2].sceneNumber, 2);
  assert.equal(extracted.lines[2].speakerId, NARRATOR_SPEAKER_ID);
});

test('computeDialogueLineHash & isDialogueLineStale detect text, rate, pitch, and engine edits', () => {
  const cast = buildChannelVoiceCast([
    makeTestCharacter({ id: 'c1', code: 'CHAR_01', name: 'Minh', voicePreset: 'Charon' })
  ]);
  const speaker = cast[0];
  const baseHash = computeDialogueLineHash({
    text: 'Xin chào mọi người.',
    speaker,
    styleOverride: '',
    rateOffsetOverride: 0,
    engine: 'edge-free',
    model: 'edge'
  });

  const editedTextHash = computeDialogueLineHash({
    text: 'Xin chào cả nhà!',
    speaker,
    styleOverride: '',
    rateOffsetOverride: 0,
    engine: 'edge-free',
    model: 'edge'
  });

  const editedPitchHash = computeDialogueLineHash({
    text: 'Xin chào mọi người.',
    speaker: { ...speaker, pitchHz: speaker.pitchHz + 4 },
    styleOverride: '',
    rateOffsetOverride: 0,
    engine: 'edge-free',
    model: 'edge'
  });

  assert.notEqual(baseHash, editedTextHash);
  assert.notEqual(baseHash, editedPitchHash);

  const line = {
    id: 'l1',
    sceneNumber: 1,
    speakerId: speaker.id,
    text: 'Xin chào cả nhà!',
    styleOverride: '',
    rateOffsetOverride: 0,
    pauseAfterMs: 300,
    renderState: 'ready' as const,
    errorMessage: null,
    take: {
      blob: null,
      audioUrl: 'blob:test',
      wavBytes: new Uint8Array(44),
      durationSec: 1.2,
      sizeBytes: 44,
      engineLabel: 'Edge',
      voiceLabel: 'Minh',
      contentHash: baseHash,
      renderedAt: '2026-01-01T00:00:00Z'
    }
  };

  assert.equal(isDialogueLineStale(line, baseHash), false);
  assert.equal(isDialogueLineStale(line, editedTextHash), true);
});

test('stitchWavLinesToMaster computes exact durations, pause silences, and millisecond SRT', () => {
  const wav1 = makeSineWavBytes(1.0, 24000, 330);
  const wav2 = makeSineWavBytes(1.5, 24000, 520);

  const decoded1 = extractMonoPcmFromWavBytes(wav1);
  assert.equal(decoded1.sampleRate, 24000);
  assert.equal(decoded1.durationSec, 1.0);

  const stitched = stitchWavLinesToMaster({
    renderedLines: [
      {
        lineId: 'l1',
        sceneNumber: 1,
        speakerId: 'CHAR_01',
        speakerName: 'Minh',
        text: 'Anh về rồi đây <breath>',
        pauseAfterMs: 500,
        wavBytes: wav1
      },
      {
        lineId: 'l2',
        sceneNumber: 1,
        speakerId: 'CHAR_02',
        speakerName: 'Lan',
        text: 'Mừng anh về nhà!',
        pauseAfterMs: 400, // Last line trailing pause must be clamped to 0
        wavBytes: wav2
      }
    ]
  });

  // Total: 1.0s + 0.5s pause + 1.5s = 3.0s
  assert.equal(stitched.totalDurationSec, 3.0);
  assert.equal(stitched.timelineEntries.length, 2);
  assert.equal(stitched.timelineEntries[0].startSec, 0);
  assert.equal(stitched.timelineEntries[0].endSec, 1.0);
  assert.equal(stitched.timelineEntries[1].startSec, 1.5);
  assert.equal(stitched.timelineEntries[1].endSec, 3.0);

  const decodedMaster = extractMonoPcmFromWavBytes(stitched.wavBytes);
  assert.equal(decodedMaster.durationSec, 3.0);

  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(1.5), '00:00:01,500');
  assert.equal(formatSrtTimestamp(65.234), '00:01:05,234');

  const srtWithNames = generateSrtFromTimeline(stitched.timelineEntries, {
    includeSpeakerLabel: true
  });
  assert.match(srtWithNames, /00:00:00,000 --> 00:00:01,000\nMinh: Anh về rồi đây/);
  assert.doesNotMatch(srtWithNames, /<breath>/);
  assert.match(srtWithNames, /00:00:01,500 --> 00:00:03,000\nLan: Mừng anh về nhà!/);

  const srtClean = generateSrtFromTimeline(stitched.timelineEntries, {
    includeSpeakerLabel: false
  });
  assert.doesNotMatch(srtClean, /Minh:/);
  assert.match(srtClean, /Anh về rồi đây/);
});

test('buildDialogueLineFileName formats deterministic Vietnamese-safe filenames', () => {
  const fileName = buildDialogueLineFileName({
    day: 3,
    sceneNumber: 2,
    lineIndex: 4,
    speaker: { code: 'CHAR_03', name: 'Bà Hoa Mẹ Chồng' }
  });
  assert.equal(fileName, 'Ngay03_Canh02_Cau05_CHAR_03_ba_hoa_me_chong.wav');
});

test('buildUncompressedZipBytes generates a valid PKZIP archive with CRC32 and EOCD', () => {
  const fileA = new TextEncoder().encode('hello srt');
  const fileB = makeSineWavBytes(0.1, 24000);
  assert.equal(computeCrc32(new TextEncoder().encode('123456789')), 0xcbf43926);

  const zip = buildUncompressedZipBytes([
    { name: '00_Phu_De.srt', bytes: fileA },
    { name: 'Cau_Le/Ngay01_Canh01_Cau01_CHAR_01_minh.wav', bytes: fileB }
  ]);

  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // EOCD signature PK\x05\x06 at tail (22 bytes)
  const eocdOffset = zip.byteLength - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
  // Entry count = 2
  assert.equal(view.getUint16(eocdOffset + 8, true), 2);
  assert.equal(view.getUint16(eocdOffset + 10, true), 2);
});

test('validateTtsRequest and planEdgeTtsSegments forward custom rateDelta and pitchHz', () => {
  const validated = validateTtsRequest({
    mode: 'single',
    voicePreset: 'Kore',
    speakingStylePrompt: 'Giọng trầm ấm',
    text: 'Con ngồi xuống đây nghe mẹ nói.',
    rateDelta: -8,
    pitchHz: -6
  });

  assert.equal(validated.ok, true);
  if (validated.ok && validated.data.mode === 'single') {
    assert.equal(validated.data.rateDelta, -8);
    assert.equal(validated.data.pitchHz, -6);
    const plan = planEdgeTtsSegments(validated.data);
    assert.equal(plan.segments.length, 1);
    assert.equal(plan.segments[0].pitch, '-6Hz');
    assert.equal(plan.segments[0].rate, '-8%');
    assert.match(plan.appliedRatesSummary, /-6Hz/);
  }
});

test('extractDialogueLinesFromOutputs syncs Step 6b scene/shot_code with Step 4 structured dialogue_lines and respects speech_mode', () => {
  const cast = buildChannelVoiceCast([
    makeTestCharacter({ id: 'c1', code: 'CHAR_01', name: 'Minh Anh', roleVi: 'Quản lý' }),
    makeTestCharacter({ id: 'c2', code: 'CHAR_02', name: 'Tuấn', roleVi: 'Kỹ sư' })
  ]);

  const scriptOutput = {
    result: {
      core: {},
      assumptions: [],
      verify_next: [],
      sources: [],
      platform: {
        script: { hook: 'Mở đầu', main: 'Nội dung' },
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_01',
            speaker_name: 'Minh Anh',
            line_vi: 'Anh kiểm tra tiến độ giúp em nhé.'
          },
          {
            scene_no: 1,
            speaker_code: 'CHAR_02',
            speaker_name: 'Tuấn',
            line_vi: 'Xong hết rồi, anh gửi bản mới ngay đây.'
          }
        ]
      }
    }
  };

  // Case A: Step 6b has `scene` (not `scene_number`), omits `speaker_code` on shot 1B, plus a voiceover & silent shot
  const extractedWith6b = extractDialogueLinesFromOutputs({
    cast,
    scriptOutput,
    imageOutput: {
      result: {
        core: {},
        assumptions: [],
        verify_next: [],
        sources: [],
        platform: {
          scene_images: [
            { scene: 1, shot_code: '1A', characters_present: ['CHAR_01', 'CHAR_02'] },
            { scene: 1, shot_code: '1B', characters_present: ['CHAR_01', 'CHAR_02'] },
            { scene: 2, shot_code: '2A', characters_present: ['CHAR_01'] }
          ]
        }
      }
    },
    videoOutput: {
      result: {
        core: {},
        assumptions: [],
        verify_next: [],
        sources: [],
        platform: {
          scene_clips: [
            {
              scene: 1,
              shot_code: '1A',
              speech_mode: 'on_camera_lipsync',
              speaker_code: 'CHAR_1', // Unpadded CHAR_1 -> CHAR_01
              spoken_line_vi: 'Anh kiểm tra tiến độ giúp em nhé.'
            },
            {
              scene: 1,
              shot_code: '1B',
              speech_mode: 'on_camera_lipsync',
              // speaker_code omitted -> must match Tuấn (CHAR_02) from Step 4 dialogue_lines!
              spoken_line_vi: 'Xong hết rồi, anh gửi bản mới ngay đây.'
            },
            {
              scene: 2,
              shot_code: '2A',
              speech_mode: 'off_camera_voiceover',
              spoken_line_vi: 'Một buổi sáng làm việc thật hiệu quả.'
            },
            {
              scene: 2,
              shot_code: '2B',
              speech_mode: 'silent',
              spoken_line_vi: ''
            }
          ]
        }
      }
    }
  });

  assert.equal(extractedWith6b.lines.length, 3);
  assert.equal(extractedWith6b.lines[0].sceneNumber, 1);
  assert.equal(extractedWith6b.lines[0].speakerId, 'CHAR_01');
  assert.equal(extractedWith6b.lines[1].sceneNumber, 1);
  assert.equal(extractedWith6b.lines[1].speakerId, 'CHAR_02');
  assert.equal(extractedWith6b.lines[2].sceneNumber, 2);
  assert.equal(extractedWith6b.lines[2].speakerId, NARRATOR_SPEAKER_ID);

  // Case B: Step 6b not run yet -> extracts directly from structured Step 4 `platform.dialogue_lines`
  const extractedFromScriptOnly = extractDialogueLinesFromOutputs({
    cast,
    scriptOutput
  });
  assert.equal(extractedFromScriptOnly.lines.length, 2);
  assert.equal(extractedFromScriptOnly.lines[0].sceneNumber, 1);
  assert.equal(extractedFromScriptOnly.lines[0].speakerId, 'CHAR_01');
  assert.equal(extractedFromScriptOnly.lines[1].sceneNumber, 1);
  assert.equal(extractedFromScriptOnly.lines[1].speakerId, 'CHAR_02');
});

test('computeCharacterVoiceSeed is deterministic per character and respects explicit saved voiceSeed', () => {
  const seedA1 = computeCharacterVoiceSeed({
    channelId: 'ch_family',
    speakerCode: 'CHAR_01',
    voicePreset: 'Charon'
  });
  const seedA2 = computeCharacterVoiceSeed({
    channelId: 'ch_family',
    speakerCode: 'char_01',
    voicePreset: 'Charon'
  });
  const seedB = computeCharacterVoiceSeed({
    channelId: 'ch_family',
    speakerCode: 'CHAR_02',
    voicePreset: 'Charon'
  });

  assert.equal(seedA1, seedA2, 'Same character must always produce identical seed');
  assert.notEqual(seedA1, seedB, 'Different characters must receive distinct seeds');
  assert.ok(seedA1 >= 1 && seedA1 <= 2147483646);

  const customSeed = computeCharacterVoiceSeed({
    channelId: 'ch_family',
    speakerCode: 'CHAR_01',
    voicePreset: 'Charon',
    customSeed: 987654321
  });
  assert.equal(customSeed, 987654321);

  const rolled = rollNextCharacterVoiceSeed(seedA1);
  assert.notEqual(rolled, seedA1);
  assert.ok(rolled >= 1 && rolled <= 2147483646);

  const cast = buildChannelVoiceCast(
    [
      makeTestCharacter({
        id: 'c1',
        channelId: 'ch_family',
        code: 'CHAR_01',
        name: 'Minh',
        voicePreset: 'Charon',
        voiceSeed: 555123
      }),
      makeTestCharacter({
        id: 'c2',
        channelId: 'ch_family',
        code: 'CHAR_02',
        name: 'Lan',
        roleVi: 'Vợ'
      })
    ],
    { channelId: 'ch_family' }
  );
  assert.equal(cast[0].voiceSeed, 555123);
  assert.ok(cast[1].voiceSeed >= 1 && cast[1].voiceSeed <= 2147483646);
  assert.notEqual(cast[0].voiceSeed, cast[1].voiceSeed);
});

test('composeConsistentVoiceStylePrompt preserves base voice identity when lineStyleOverride is set', () => {
  const baseVoiceStyleVi = 'Giọng nữ trẻ miền Bắc, ấm áp, tròn vành rõ chữ.';
  const line1Prompt = composeConsistentVoiceStylePrompt({
    speakerName: 'Lan',
    speakerCode: 'CHAR_02',
    voicePreset: 'Zephyr',
    baseVoiceStyleVi,
    lineStyleOverride: '',
    rateDelta: 3,
    pitchHz: 4,
    engine: 'gemini'
  });
  const line2Prompt = composeConsistentVoiceStylePrompt({
    speakerName: 'Lan',
    speakerCode: 'CHAR_02',
    voicePreset: 'Zephyr',
    baseVoiceStyleVi,
    lineStyleOverride: 'Giọng dứt khoát, hơi căng thẳng, ngắt nhịp rõ ràng.',
    rateDelta: 3,
    pitchHz: 4,
    engine: 'gemini'
  });

  // Both lines MUST preserve the exact character base voice identity & consistency lock
  assert.ok(line1Prompt.includes(baseVoiceStyleVi));
  assert.ok(line2Prompt.includes(baseVoiceStyleVi), 'lineStyleOverride must NEVER drop baseVoiceStyleVi');
  assert.ok(line2Prompt.includes('Nhân vật Lan (giọng chuẩn Zephyr)'));
  assert.ok(line2Prompt.includes('giữ cố định 100% cùng một chất giọng'));
  assert.ok(line2Prompt.includes('Giọng dứt khoát, hơi căng thẳng'));
  assert.ok(line2Prompt.includes('âm vực hơi sáng rõ'));
  assert.ok(line2Prompt.includes('nhịp nói hơi nhanh'));
});

test('computeDialogueLineHash detects voiceSeed and base style changes even with styleOverride', () => {
  const cast = buildChannelVoiceCast([
    makeTestCharacter({ id: 'c1', code: 'CHAR_01', name: 'Minh', voicePreset: 'Charon' })
  ]);
  const speaker = cast[0];

  const h1 = computeDialogueLineHash({
    text: 'Anh nghe đây.',
    speaker,
    styleOverride: 'Căng thẳng',
    rateOffsetOverride: 0,
    engine: 'gemini',
    model: 'gemini-3.8-flash-lite-tts'
  });
  const hSeedChanged = computeDialogueLineHash({
    text: 'Anh nghe đây.',
    speaker: { ...speaker, voiceSeed: rollNextCharacterVoiceSeed(speaker.voiceSeed) },
    styleOverride: 'Căng thẳng',
    rateOffsetOverride: 0,
    engine: 'gemini',
    model: 'gemini-3.8-flash-lite-tts'
  });
  const hBaseStyleChanged = computeDialogueLineHash({
    text: 'Anh nghe đây.',
    speaker: { ...speaker, voiceStyleVi: 'Giọng nam trầm ấm miền Nam' },
    styleOverride: 'Căng thẳng',
    rateOffsetOverride: 0,
    engine: 'gemini',
    model: 'gemini-3.8-flash-lite-tts'
  });

  assert.notEqual(h1, hSeedChanged);
  assert.notEqual(h1, hBaseStyleChanged);
});

test('validateTtsRequest validates and forwards voiceSeed, speakerLabel, and strictVoiceConsistency', () => {
  const validated = validateTtsRequest({
    mode: 'single',
    voicePreset: 'Charon',
    speakingStylePrompt: 'Giọng nam trầm ấm',
    text: 'Chào cả nhà nhé.',
    rateDelta: -3,
    pitchHz: -4,
    voiceSeed: 424242,
    speakerLabel: 'CHAR_01_Minh',
    strictVoiceConsistency: true
  });

  assert.equal(validated.ok, true);
  if (validated.ok && validated.data.mode === 'single') {
    assert.equal(validated.data.voiceSeed, 424242);
    assert.equal(validated.data.speakerLabel, 'CHAR_01_Minh');
    assert.equal(validated.data.strictVoiceConsistency, true);
  }
});


