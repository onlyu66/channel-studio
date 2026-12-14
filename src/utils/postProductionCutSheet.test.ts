import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCinematicCutSheetData,
  buildCinematicCutSheetText,
  buildSubtitlesSrt,
  formatSrtTimestamp
} from './postProductionCutSheet';
import type { MultiPlatformShotEntry } from './sceneConsistencyEngine';

function makeShot(overrides: Partial<MultiPlatformShotEntry> & {
  shotCode: string;
  sceneNumber: number | null;
  durationSec?: number;
  speechMode?: 'on_camera_lipsync' | 'off_camera_voiceover' | 'silent';
  speakerCode?: string | null;
  speakerName?: string | null;
  spokenLineVi?: string;
  locationId?: string;
  motionPromptEn?: string;
}): MultiPlatformShotEntry {
  const dur = overrides.durationSec ?? 5;
  const speechMode = overrides.speechMode ?? 'silent';
  const spokenLineVi = overrides.spokenLineVi ?? '';
  return {
    frameId: `frame_${overrides.shotCode}`,
    slotKey: `slot_${overrides.shotCode}`,
    shotCode: overrides.shotCode,
    sceneNumber: overrides.sceneNumber,
    label: overrides.label || `Cảnh ${overrides.shotCode}`,
    matchedCharacterCodes: overrides.matchedCharacterCodes || ['CHAR_01'],
    matchedLocation: overrides.locationId
      ? {
          id: overrides.locationId,
          nameVi: `Bối cảnh ${overrides.locationId}`,
          settingDnaEn: 'Living room',
          lightingTimeEn: 'Warm 3000K'
        }
      : null,
    matchedChannelLocation: null,
    previousShotCode: null,
    continuityNote: '',
    flowRecipe: {
      flowMode: 'ingredients_to_video',
      ingredients: [],
      instructionVi: '',
      instructionEn: ''
    },
    imagePromptEn: 'Prompt',
    motionPromptEn: overrides.motionPromptEn ?? 'Subtle natural movement.',
    speechSpec: {
      speechMode,
      speakerCode: overrides.speakerCode ?? null,
      speakerName: overrides.speakerName ?? null,
      listenerCodes: [],
      spokenLineVi,
      deliveryToneEn: 'calm',
      durationSec: dur,
      languageLabelEn: 'Vietnamese',
      pacing: {
        wordCount: spokenLineVi ? spokenLineVi.split(/\s+/).length : 0,
        estimatedSec: spokenLineVi ? 3 : 0,
        targetDurationSec: dur,
        recommendedDurationSec: dur,
        status: spokenLineVi ? 'ok' : 'empty',
        messageVi: 'Vừa nhịp'
      }
    },
    dialogueCue: null
  };
}

test('formatSrtTimestamp formats HH:MM:SS,mmm cleanly including millisecond rollover', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(-3), '00:00:00,000');
  assert.equal(formatSrtTimestamp(5.25), '00:00:05,250');
  assert.equal(formatSrtTimestamp(59.9999), '00:01:00,000');
  assert.equal(formatSrtTimestamp(3661.5), '01:01:01,500');
});

test('buildSubtitlesSrt skips COVER and silent shots while preserving exact cumulative timeline without overlapping cues', () => {
  const shots: MultiPlatformShotEntry[] = [
    makeShot({ shotCode: 'COVER', sceneNumber: null, durationSec: 5 }),
    makeShot({
      shotCode: '1A',
      sceneNumber: 1,
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      speakerName: 'Lan',
      spokenLineVi: 'Mẹ ơi, nghe con giải thích đã!'
    }),
    makeShot({
      shotCode: '2A',
      sceneNumber: 2,
      durationSec: 4,
      speechMode: 'silent',
      spokenLineVi: ''
    }),
    makeShot({
      shotCode: '3A',
      sceneNumber: 3,
      durationSec: 6,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_02',
      speakerName: 'Mẹ chồng',
      spokenLineVi: 'Tôi không cần nghe cô nói thêm nữa.'
    })
  ];

  const srt = buildSubtitlesSrt({ shots });
  assert.equal(srt.cueCount, 2);
  assert.equal(srt.totalDurationSec, 15);
  assert.match(srt.srtText, /^1\n00:00:00,100 --> 00:00:04,850\nMẹ ơi, nghe con giải thích đã!/);
  // Shot 2A (4s silent: 5s -> 9s) is skipped, so Shot 3A starts at 9.1s and ends at 14.85s
  assert.match(
    srt.srtText,
    /2\n00:00:09,100 --> 00:00:14,850\nTôi không cần nghe cô nói thêm nữa\./
  );

  // Zero-dialogue case
  const silentOnly = buildSubtitlesSrt({
    shots: [makeShot({ shotCode: '1A', sceneNumber: 1, durationSec: 5, speechMode: 'silent' })]
  });
  assert.equal(silentOnly.cueCount, 0);
  assert.equal(silentOnly.srtText, '');
  assert.equal(silentOnly.totalDurationSec, 5);
});

test('buildCinematicCutSheetText detects Cut on Action + SFX, J-Cut, L-Cut, location Hard Cut, and BGM block', () => {
  const shots: MultiPlatformShotEntry[] = [
    makeShot({
      shotCode: '1A',
      sceneNumber: 1,
      locationId: 'LOC_01',
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_02',
      speakerName: 'Mẹ chồng',
      spokenLineVi: 'Mày cút ra khỏi nhà!',
      motionPromptEn: 'CHAR_02 swings the water bucket forward with both hands and splashes water.'
    }),
    makeShot({
      shotCode: '2A',
      sceneNumber: 2,
      locationId: 'LOC_01',
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      speakerName: 'Lan',
      spokenLineVi: 'Con không làm gì sai hết.',
      motionPromptEn: 'CHAR_01 shivers while holding her gaze.'
    }),
    makeShot({
      shotCode: '3A',
      sceneNumber: 3,
      locationId: 'LOC_01',
      durationSec: 4,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_02',
      speakerName: 'Mẹ chồng',
      spokenLineVi: 'Còn dám cãi à?',
      motionPromptEn: 'CHAR_02 glares coldly.'
    }),
    makeShot({
      shotCode: '4A',
      sceneNumber: 4,
      locationId: 'LOC_01',
      durationSec: 4,
      speechMode: 'silent',
      motionPromptEn: 'CHAR_01 bows her head in quiet shock.'
    }),
    makeShot({
      shotCode: '5A',
      sceneNumber: 5,
      locationId: 'LOC_02',
      durationSec: 5,
      speechMode: 'silent',
      motionPromptEn: 'CHAR_01 walks slowly through the night courtyard.'
    })
  ];

  const data = buildCinematicCutSheetData({
    topicTitle: 'Đêm giỗ định mệnh',
    shots,
    backgroundMusicVi: 'Cello trầm căng thẳng -20dB',
    assemblyNotesVi: 'Giữ room tone phòng khách xuyên suốt LOC_01.'
  });

  assert.equal(data.totalDurationSec, 23);
  assert.equal(data.spokenCueCount, 3);
  assert.equal(data.rows.length, 5);

  // 1A -> 2A: splash -> Cut on Action + SFX
  assert.match(data.rows[0].transitionToNextVi || '', /Cut on Action \+ SFX/);
  // 2A (CHAR_01) -> 3A (CHAR_02) same LOC -> J-Cut 0.3s
  assert.match(data.rows[1].transitionToNextVi || '', /J-Cut 0\.3s/);
  // 3A (dialogue) -> 4A (silent reaction) same LOC -> L-Cut 0.3s
  assert.match(data.rows[2].transitionToNextVi || '', /L-Cut 0\.3s/);
  // 4A (LOC_01) -> 5A (LOC_02) -> Hard Cut chuyển bối cảnh
  assert.match(data.rows[3].transitionToNextVi || '', /Hard Cut chuyển bối cảnh \(LOC_01 → LOC_02\)/);
  // Last shot has null transition
  assert.equal(data.rows[4].transitionToNextVi, null);

  const formatted = buildCinematicCutSheetText({
    topicTitle: 'Đêm giỗ định mệnh',
    shots,
    backgroundMusicVi: 'Cello trầm căng thẳng -20dB'
  });
  assert.match(formatted, /PHIẾU CẮT DỰNG ĐIỆN ẢNH CAPCUT/);
  assert.match(formatted, /Tổng thời lượng dự kiến: 23s/);
  assert.match(formatted, /Cello trầm căng thẳng -20dB/);
});
