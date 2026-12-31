import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCinematicCutSheetData,
  buildCinematicCutSheetText,
  buildMusePart5PostProductionSpec,
  buildSubtitlesSrt,
  compactHookTitleVi,
  escapeSubtitleQuotesVi,
  formatSrtTimestamp,
  resolveEffectivePart5TargetDurationSec,
  resolveMuseOutputSpec
} from './postProductionCutSheet';
import { resolveEffectiveVideoDurationPolicy } from '../config/durationPresets';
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

test('buildMusePart5PostProductionSpec classifies trim tags, skips COVER, forbids J/L-Cut on lip-sync, and formats verbatim subtitles safely without backslash-quotes', () => {
  const shots: MultiPlatformShotEntry[] = [
    makeShot({ shotCode: 'COVER', sceneNumber: null, durationSec: 5 }),
    makeShot({
      shotCode: '1A',
      sceneNumber: 1,
      locationId: 'LOC_01',
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      spokenLineVi: 'Mẹ bảo "ghi rõ từng đồng",\ncon đã ghi đủ rồi!',
      motionPromptEn: 'CHAR_01 swings the heavy metal bucket and splashes water forward.'
    }),
    makeShot({
      shotCode: '1B',
      sceneNumber: 1,
      locationId: 'LOC_01',
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_02',
      spokenLineVi: 'Cô còn dám cãi tay đôi với tôi à?',
      motionPromptEn: 'CHAR_02 glares steadily across the table.'
    }),
    makeShot({
      shotCode: '2A',
      sceneNumber: 2,
      locationId: 'LOC_02',
      durationSec: 4,
      speechMode: 'off_camera_voiceover',
      speakerCode: null,
      spokenLineVi: 'Đêm hôm ấy, không ai ngờ mọi chuyện lại rẽ sang hướng khác.',
      motionPromptEn: 'Slow steady shot of the empty rainy courtyard.'
    }),
    makeShot({
      shotCode: '2B',
      sceneNumber: 2,
      locationId: 'LOC_02',
      durationSec: 4,
      speechMode: 'silent',
      motionPromptEn: 'CHAR_01 exhales quietly looking into the distance.'
    })
  ];

  const spec = buildMusePart5PostProductionSpec({
    aspectRatio: '9:16',
    hookTitle: 'Tập 1: Bát nước lạnh trong phòng khách — sự thật về cuốn sổ chợ khiến cả nhà sững sờ',
    shots,
    backgroundMusic: 'Piano trầm căng thẳng 78 BPM',
    assemblyNotes: 'Cắt sát nhịp hất nước giữa 1A và 1B.'
  });

  // Output spec & Cold Open default Off
  assert.match(spec, /OUTPUT SPEC: 1080x1920 \(9:16\) \| 30fps CFR \| 48kHz stereo AAC \| yuv420p \| H\.264\/AAC/);
  assert.match(spec, /- COLD OPEN: Off/);

  // Hook title compacted cleanly at clause boundary, no ellipsis
  assert.match(spec, /- HOOK TITLE \(0\.0s–3\.0s\): "Tập 1: Bát nước lạnh trong phòng khách"/);
  assert.doesNotMatch(spec, /\.\.\./);

  // Skips COVER, matches exact shotCode, classifies all 3 tags, NEVER emits J-Cut / L-Cut
  assert.doesNotMatch(spec, /\bCOVER\s*\|/);
  assert.match(spec, /1A \| target 5s \| action_tail \| next: Cut on Action \+ SFX \(water splash impact\)/);
  assert.match(spec, /1B \| target 5s \| tight_dialogue \| next: clean hard cut \(LOC_01 -> LOC_02\)/);
  assert.match(spec, /2A \| target 4s \| tight_dialogue \| next: clean cut/);
  assert.match(spec, /2B \| target 4s \| emotional_hold \| next: end hold \+ fade out/);
  assert.doesNotMatch(spec, /J-Cut|L-Cut/i);

  // Verbatim subtitles include BOTH on_camera_lipsync & off_camera_voiceover, replace " with ', zero \"
  assert.match(
    spec,
    /1A: "Mẹ bảo 'ghi rõ từng đồng', con đã ghi đủ rồi!"/
  );
  assert.match(spec, /1B: "Cô còn dám cãi tay đôi với tôi à\?"/);
  assert.match(spec, /2A: "Đêm hôm ấy, không ai ngờ mọi chuyện lại rẽ sang hướng khác\."/);
  assert.doesNotMatch(spec, /\\"/);
  assert.doesNotMatch(spec, /^\s*2B:/m);

  // Audio mix & BGM + Notes included
  assert.match(spec, /BGM \(-18dB\.\.-22dB ducked\): Piano trầm căng thẳng 78 BPM \| Notes: Cắt sát nhịp hất nước giữa 1A và 1B\./);
});

test('buildMusePart5PostProductionSpec handles silent-only episodes, empty hookTitle/BGM/notes fallbacks, compactHookTitleVi, escapeSubtitleQuotesVi, and all 4 aspect ratios', () => {
  // All 4 AR mappings
  assert.match(resolveMuseOutputSpec('9:16'), /^1080x1920 \(9:16\)/);
  assert.match(resolveMuseOutputSpec('16:9'), /^1920x1080 \(16:9\)/);
  assert.match(resolveMuseOutputSpec('4:5'), /^1080x1350 \(4:5\)/);
  assert.match(resolveMuseOutputSpec('1:1'), /^1080x1080 \(1:1\)/);

  // Quote sanitization helper never outputs \"
  assert.equal(
    escapeSubtitleQuotesVi('Anh nói "không sao đâu"\nnhưng tay run.'),
    "Anh nói 'không sao đâu' nhưng tay run."
  );
  assert.doesNotMatch(escapeSubtitleQuotesVi('"Test"'), /\\"/);

  // Hook title compaction never cuts mid-word or appends ellipsis
  assert.equal(compactHookTitleVi('   '), '');
  const compactedNoPunct = compactHookTitleVi(
    'Một buổi tối yên bình bỗng biến thành cuộc đối đầu nảy lửa giữa hai thế hệ trong căn nhà nhỏ'
  );
  assert.ok(compactedNoPunct.split(/\s+/).length <= 12);
  assert.doesNotMatch(compactedNoPunct, /\.\.\./);

  // Silent-only + empty hookTitle + empty backgroundMusic + empty assemblyNotes fallbacks
  const silentSpec = buildMusePart5PostProductionSpec({
    aspectRatio: '16:9',
    hookTitle: '   ',
    shots: [
      makeShot({ shotCode: 'COVER', sceneNumber: null, durationSec: 5 }),
      makeShot({ shotCode: '1A', sceneNumber: 1, durationSec: 5, speechMode: 'silent' })
    ],
    backgroundMusic: '',
    assemblyNotes: ''
  });

  assert.match(silentSpec, /OUTPUT SPEC: 1920x1080 \(16:9\)/);
  assert.match(silentSpec, /- HOOK TITLE \(0\.0s–3\.0s\): None \(skip hook overlay\)/);
  assert.match(silentSpec, /None \(silent\/visual-only — skip subtitles & \.srt\)/);
  assert.match(
    silentSpec,
    /BGM \(-18dB\.\.-22dB ducked\): Subtle dramatic underscore matching scene mood$/m
  );
  assert.doesNotMatch(silentSpec, /\| Notes:/);
});

test('buildMusePart5PostProductionSpec appends Target post-trim when explicit (plus split note for multi-part) and stays byte-for-byte identical when auto/omitted', () => {
  const baseParams = {
    aspectRatio: '9:16' as const,
    hookTitle: 'Bí mật bữa cơm tối',
    shots: [
      makeShot({ shotCode: '1A', sceneNumber: 1, durationSec: 5, speechMode: 'on_camera_lipsync', spokenLineVi: 'Mẹ nghe con nói đã.' }),
      makeShot({ shotCode: '2A', sceneNumber: 2, durationSec: 5, speechMode: 'silent' })
    ],
    backgroundMusic: 'Piano trầm',
    assemblyNotes: ''
  };

  // 1. Omitted vs auto -> byte-for-byte identical, no Target post-trim suffix
  const specOmitted = buildMusePart5PostProductionSpec(baseParams);
  const specAuto = buildMusePart5PostProductionSpec({
    ...baseParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({})
  });
  assert.equal(specAuto, specOmitted);
  assert.doesNotMatch(specOmitted, /Target post-trim:/);

  // 2. Explicit fast_25_40 -> appends | Target post-trim: 25–40s
  const specFast = buildMusePart5PostProductionSpec({
    ...baseParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({ channelPreset: 'fast_25_40' })
  });
  assert.match(
    specFast,
    /- OUTPUT SPEC: 1080x1920 \(9:16\) \| 30fps CFR \| 48kHz stereo AAC \| yuv420p \| H\.264\/AAC \| Target post-trim: 25–40s$/m
  );
  assert.doesNotMatch(specFast, /split 2–3 parts/);

  // 3. Explicit series_2_3m and custom 150s -> appends (split 2–3 parts)
  const specSeries = buildMusePart5PostProductionSpec({
    ...baseParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({ channelPreset: 'series_2_3m' })
  });
  assert.match(specSeries, /Target post-trim: 120–180s \(split 2–3 parts\)/);

  const specCustom150 = buildMusePart5PostProductionSpec({
    ...baseParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({
      channelPreset: 'custom',
      channelCustomSec: 150
    })
  });
  assert.match(specCustom150, /Target post-trim: 128–173s \(split 2–3 parts\)/);
});

test('resolveEffectivePart5TargetDurationSec & buildMusePart5PostProductionSpec expand target for external_dubbing and silent_render when speech exceeds durationSec, while keeping veo3_native_lipsync and silent unchanged', () => {
  const longSpeechShot = makeShot({
    shotCode: '1A',
    sceneNumber: 1,
    locationId: 'LOC_01',
    durationSec: 5,
    speechMode: 'on_camera_lipsync',
    speakerCode: 'CHAR_01',
    spokenLineVi:
      'Mẹ ơi con đã ghi chép đầy đủ từng khoản chi tiêu trong suốt cả tháng vừa qua vào quyển sổ này rồi ạ.',
    motionPromptEn: 'CHAR_01 holds the ledger gently across the table.'
  });
  // Override pacing.estimatedSec deterministically to 6.8s (> 5s)
  longSpeechShot.speechSpec!.pacing = {
    wordCount: 24,
    estimatedSec: 6.8,
    targetDurationSec: 5,
    recommendedDurationSec: 8,
    status: 'overflow',
    messageVi: 'Quá dài cho clip 5s'
  };

  const silentShot = makeShot({
    shotCode: '1B',
    sceneNumber: 1,
    locationId: 'LOC_01',
    durationSec: 5,
    speechMode: 'silent',
    motionPromptEn: 'CHAR_02 looks quietly down at the table.'
  });

  // Direct helper checks
  const extRes = resolveEffectivePart5TargetDurationSec(longSpeechShot, 5, 'external_dubbing');
  assert.equal(extRes.targetSec, 8);
  assert.equal(extRes.expandedFromSec, 5);

  const silentModeRes = resolveEffectivePart5TargetDurationSec(longSpeechShot, 5, 'silent_render');
  assert.equal(silentModeRes.targetSec, 8);

  const nativeRes = resolveEffectivePart5TargetDurationSec(longSpeechShot, 5, 'veo3_native_lipsync');
  assert.equal(nativeRes.targetSec, 5);
  assert.equal(nativeRes.expandedFromSec, null);

  const silentShotRes = resolveEffectivePart5TargetDurationSec(silentShot, 5, 'external_dubbing');
  assert.equal(silentShotRes.targetSec, 5);

  // Spec generation checks
  const specDub = buildMusePart5PostProductionSpec({
    aspectRatio: '9:16',
    hookTitle: 'Bí mật cuốn sổ',
    shots: [longSpeechShot, silentShot],
    motionAudioMode: 'external_dubbing'
  });
  assert.match(specDub, /1A \| target 8s/);
  assert.match(specDub, /hold\/freeze tail to fit ~6\.8s voiceover; clip gen 5s/);
  assert.match(specDub, /1B \| target 5s/);

  const specNative = buildMusePart5PostProductionSpec({
    aspectRatio: '9:16',
    hookTitle: 'Bí mật cuốn sổ',
    shots: [longSpeechShot, silentShot],
    motionAudioMode: 'veo3_native_lipsync'
  });
  assert.match(specNative, /1A \| target 5s/);
  assert.doesNotMatch(specNative, /hold\/freeze tail/);
});

test('sfxCue "impact" sets action_tail only on non-dialogue non-final shots, keeps tight_dialogue on spoken shots with (impact), and keeps end hold + fade out on last shot', () => {
  const silentImpactShot: MultiPlatformShotEntry = {
    ...makeShot({
      shotCode: '1A',
      sceneNumber: 1,
      locationId: 'LOC_01',
      durationSec: 4,
      speechMode: 'silent',
      motionPromptEn: 'CHAR_01 pauses looking down at the table.'
    }),
    sfxCue: 'impact'
  };

  const spokenImpactShot = makeShot({
    shotCode: '1B',
    sceneNumber: 1,
    locationId: 'LOC_01',
    durationSec: 5,
    speechMode: 'on_camera_lipsync',
    speakerCode: 'CHAR_01',
    spokenLineVi: 'Từ hôm nay chuyện này chấm dứt tại đây.',
    motionPromptEn: 'CHAR_01 stares straight ahead.'
  });

  const finalImpactShot: MultiPlatformShotEntry = {
    ...makeShot({
      shotCode: '2A',
      sceneNumber: 2,
      locationId: 'LOC_02',
      durationSec: 4,
      speechMode: 'silent',
      motionPromptEn: 'Empty living room after everyone leaves.'
    }),
    sfxCue: 'impact'
  };

  const spec = buildMusePart5PostProductionSpec({
    aspectRatio: '9:16',
    hookTitle: 'Lật kèo cuối tập',
    shots: [silentImpactShot, spokenImpactShot, finalImpactShot],
    sfxCueByShotCode: { '1B': 'impact' }
  });

  // 1A (silent + sfxCue=impact, not last) -> action_tail + Cut on Action + SFX (impact)
  assert.match(spec, /1A \| target 4s \| action_tail \| next: Cut on Action \+ SFX \(impact\)/);
  // 1B (dialogue + sfxCue=impact via sfxCueByShotCode) -> tight_dialogue + Cut on Action + SFX (impact)
  assert.match(spec, /1B \| target 5s \| tight_dialogue \| next: Cut on Action \+ SFX \(impact\)/);
  // 2A (last shot + sfxCue=impact) -> emotional_hold + end hold + fade out
  assert.match(spec, /2A \| target 4s \| emotional_hold \| next: end hold \+ fade out/);

  const cutSheet = buildCinematicCutSheetData({
    topicTitle: 'Lật kèo cuối tập',
    shots: [silentImpactShot, spokenImpactShot, finalImpactShot],
    sfxCueByShotCode: { '1B': 'impact' }
  });
  assert.match(cutSheet.rows[0].transitionToNextVi || '', /Cut on Action \+ SFX \(impact/);
  assert.match(cutSheet.rows[1].transitionToNextVi || '', /Cut on Action \+ SFX \(impact/);
  assert.equal(cutSheet.rows[2].transitionToNextVi, null);
});

test('compactHookTitleVi preserves "Chồng không cho vợ ngồi chung mâm", 3B tone "striking directly at pride" does NOT trigger physical impact SFX, and strong action + dialogue enforces 3s floor', () => {
  assert.equal(
    compactHookTitleVi('Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết'),
    'Chồng không cho vợ ngồi chung mâm'
  );
  assert.equal(
    compactHookTitleVi('Chồng không cho vợ ngồi chung mâm và cái kết'),
    'Chồng không cho vợ ngồi chung mâm'
  );

  const shot3B: MultiPlatformShotEntry = {
    ...makeShot({
      shotCode: '3B',
      sceneNumber: 3,
      locationId: 'LOC_04',
      durationSec: 4,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_15',
      spokenLineVi: 'Anh lo nổi cả nhà này sao?',
      motionPromptEn:
        'CHAR_15 holds steady eye contact. Single speaker CHAR_15 speaks in consistent Northern Vietnamese accent (consistent voice timbre across shots, striking directly at pride): "Anh lo nổi cả nhà này sao?".'
    })
  };

  const shot2G: MultiPlatformShotEntry = {
    ...makeShot({
      shotCode: '2G',
      sceneNumber: 2,
      locationId: 'LOC_04',
      durationSec: 2,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_16',
      spokenLineVi: 'Cô cút ngay!',
      motionPromptEn: 'CHAR_16 stands up abruptly and slams his hand down.'
    }),
    rawActionTextEn: 'CHAR_16 stands up abruptly and slams his hand down.'
  };

  const shot4C: MultiPlatformShotEntry = {
    ...makeShot({
      shotCode: '4C',
      sceneNumber: 4,
      locationId: 'LOC_04',
      durationSec: 3,
      speechMode: 'silent',
      motionPromptEn: 'CHAR_15 closes the door firmly.'
    }),
    rawActionTextEn: 'CHAR_15 đóng cửa bước ra ngoài.'
  };

  const spec = buildMusePart5PostProductionSpec({
    aspectRatio: '9:16',
    hookTitle: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
    shots: [shot2G, shot3B, shot4C]
  });

  assert.match(spec, /HOOK TITLE \(0\.0s–3\.0s\): "Chồng không cho vợ ngồi chung mâm"/);
  assert.match(spec, /2G \| target 3s \| action_tail \| next: Cut on Action \+ SFX \(physical impact \/ prop sound\)/);
  assert.match(spec, /3B \| target 4s \| tight_dialogue \| next: clean cut/);
  assert.doesNotMatch(spec, /3B \|.*(?:action_tail|physical impact)/);
  assert.match(spec, /4C \| target 3s \| action_tail \| next: end hold \+ fade out/);
});

