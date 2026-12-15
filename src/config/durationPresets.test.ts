import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_VIDEO_DURATION_PRESETS,
  DEFAULT_CUSTOM_DURATION_SEC,
  MAX_CUSTOM_DURATION_SEC,
  MIN_CUSTOM_DURATION_SEC,
  MULTI_PART_THRESHOLD_SEC,
  VIDEO_DURATION_PRESET_LIST,
  buildTargetDurationPolicyXmlBlock,
  buildTargetDurationPolicyXmlLine,
  clampCustomDurationSec,
  isNonVideoContentFormat,
  normalizeVideoDurationPreset,
  parseCustomDurationSecOrUndefined,
  resolveEffectiveVideoDurationPolicy,
  sanitizeIncomingDurationPolicy
} from './durationPresets';
import { getPresetPlatformProfiles } from './defaultPlatforms';
import { migrateCalendarItemInMemory, migrateChannelInMemory } from '../lib/data/schemas';
import { createDefaultChannelProfile } from '../utils/contextBuilder';

test('resolveEffectiveVideoDurationPolicy: 2-tier inheritance (Item override > Channel default > auto)', () => {
  // 1. Both omitted -> auto (backward compatible)
  const autoDefault = resolveEffectiveVideoDurationPolicy({});
  assert.equal(autoDefault.preset, 'auto');
  assert.equal(autoDefault.source, 'auto');
  assert.equal(autoDefault.isExplicit, false);
  assert.equal(autoDefault.minSec, null);
  assert.equal(autoDefault.maxSec, null);

  // 2. Channel default only -> inherited by Item
  const inherited = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'fast_25_40'
  });
  assert.equal(inherited.preset, 'fast_25_40');
  assert.equal(inherited.source, 'channel_default');
  assert.equal(inherited.isExplicit, true);
  assert.equal(inherited.minSec, 25);
  assert.equal(inherited.maxSec, 40);
  assert.equal(inherited.targetSec, 32);
  assert.equal(inherited.recommendedShotsMin, 5);
  assert.equal(inherited.recommendedShotsMax, 7);
  assert.equal(inherited.dialogueWordsMin, 55);
  assert.equal(inherited.dialogueWordsMax, 110);

  // 3. Item explicit override wins over Channel default
  const itemOverride = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'fast_25_40',
    itemPreset: 'deep_75_120'
  });
  assert.equal(itemOverride.preset, 'deep_75_120');
  assert.equal(itemOverride.source, 'item_override');
  assert.equal(itemOverride.isExplicit, true);
  assert.equal(itemOverride.minSec, 75);
  assert.equal(itemOverride.maxSec, 120);

  // 4. Item explicit 'auto' disables Channel default
  const itemDisableChannel = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'standard_45_75',
    itemPreset: 'auto'
  });
  assert.equal(itemDisableChannel.preset, 'auto');
  assert.equal(itemDisableChannel.source, 'item_override');
  assert.equal(itemDisableChannel.isExplicit, false);

  // 5. Invalid/stale itemPreset safely falls back to Channel default
  const invalidItemFallsBack = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'standard_45_75',
    itemPreset: 'bogus_preset'
  });
  assert.equal(invalidItemFallsBack.preset, 'standard_45_75');
  assert.equal(invalidItemFallsBack.source, 'channel_default');
  assert.equal(invalidItemFallsBack.isExplicit, true);
});

test('custom duration preset: safe clamping, interpolation at boundary points, and >=120s multi-part guidance', () => {
  // Clamping edge cases
  assert.equal(clampCustomDurationSec(5), MIN_CUSTOM_DURATION_SEC);
  assert.equal(clampCustomDurationSec(999), MAX_CUSTOM_DURATION_SEC);
  assert.equal(clampCustomDurationSec(NaN), DEFAULT_CUSTOM_DURATION_SEC);
  assert.equal(clampCustomDurationSec(''), DEFAULT_CUSTOM_DURATION_SEC);
  assert.equal(clampCustomDurationSec('45.6'), 46);
  assert.equal(parseCustomDurationSecOrUndefined(''), undefined);
  assert.equal(parseCustomDurationSecOrUndefined(null), undefined);
  assert.equal(parseCustomDurationSecOrUndefined('90'), 90);
  assert.equal(normalizeVideoDurationPreset(' custom '), 'custom');
  assert.equal(normalizeVideoDurationPreset('invalid'), undefined);

  // Boundary points: 15s, 35s, 90s, 119s, 120s, 180s, 300s
  const p15 = resolveEffectiveVideoDurationPolicy({ channelPreset: 'custom', channelCustomSec: 15 });
  assert.equal(p15.targetSec, 15);
  assert.equal(p15.minSec, 15);
  assert.equal(p15.maxSec, 17);
  assert.equal(p15.recommendedShotsMin, 3);
  assert.equal(p15.recommendedShotsMax, 4);
  assert.equal(p15.shouldRecommendMultiPart, false);

  const p35 = resolveEffectiveVideoDurationPolicy({ channelPreset: 'custom', channelCustomSec: 35 });
  assert.equal(p35.targetSec, 35);
  assert.equal(p35.minSec, 30);
  assert.equal(p35.maxSec, 40);
  assert.equal(p35.shouldRecommendMultiPart, false);

  const p90 = resolveEffectiveVideoDurationPolicy({ channelPreset: 'custom', channelCustomSec: 90 });
  assert.equal(p90.targetSec, 90);
  assert.equal(p90.minSec, 77);
  assert.equal(p90.maxSec, 103);
  assert.equal(p90.recommendedShotsMin, 13);
  assert.equal(p90.recommendedShotsMax, 17);
  assert.equal(p90.shouldRecommendMultiPart, false);

  const p119 = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'custom',
    channelCustomSec: MULTI_PART_THRESHOLD_SEC - 1
  });
  assert.equal(p119.shouldRecommendMultiPart, false);

  // Refinement #4: custom >= 120s triggers multi-part recommendation with CHAR_xx/LOC_xx guidance
  for (const sec of [120, 180, 300]) {
    const pLong = resolveEffectiveVideoDurationPolicy({ channelPreset: 'custom', channelCustomSec: sec });
    assert.equal(pLong.targetSec, sec);
    assert.equal(pLong.shouldRecommendMultiPart, true, `Expected multi-part for custom ${sec}s`);
    assert.match(pLong.pacingGuidanceEn, /2-3 short parts.*CHAR_xx\/LOC_xx/i);
    assert.match(pLong.pacingGuidanceVi, /2–3 phần ngắn.*CHAR_xx\/LOC_xx/);
  }

  // series_2_3m also sets shouldRecommendMultiPart = true
  const series = resolveEffectiveVideoDurationPolicy({ channelPreset: 'series_2_3m' });
  assert.equal(series.shouldRecommendMultiPart, true);
  assert.match(series.pacingGuidanceEn, /CHAR_xx\/LOC_xx/);
});

test('buildTargetDurationPolicyXmlBlock: compact <= 250 chars for every preset and empty for auto', () => {
  assert.equal(buildTargetDurationPolicyXmlLine(resolveEffectiveVideoDurationPolicy({})), '');
  assert.equal(buildTargetDurationPolicyXmlBlock(resolveEffectiveVideoDurationPolicy({})), '');

  assert.equal(VIDEO_DURATION_PRESET_LIST.length, ALL_VIDEO_DURATION_PRESETS.length);

  for (const preset of ALL_VIDEO_DURATION_PRESETS) {
    if (preset === 'auto') continue;
    const sampleSeconds = preset === 'custom' ? [15, 45, 120, 300] : [undefined];
    for (const sec of sampleSeconds) {
      const policy = resolveEffectiveVideoDurationPolicy({
        channelPreset: preset,
        channelCustomSec: sec
      });
      const block = buildTargetDurationPolicyXmlBlock(policy);
      assert.ok(block.startsWith('<target_duration_policy>\n'));
      assert.ok(block.endsWith('\n</target_duration_policy>'));
      assert.ok(
        block.length <= 250,
        `Expected XML block <= 250 chars for ${preset}/${sec ?? 'n/a'}, got ${block.length}: ${block}`
      );
      assert.match(block, new RegExp(`preset=${preset}`));
      assert.match(block, /target=\d+-\d+s/);
      assert.match(block, /shots=\d+-\d+/);
      assert.match(block, /dialogue_vi=\d+-\d+w/);
    }
  }
});

test('isNonVideoContentFormat detects static/text/photo/carousel formats and keeps video formats eligible', () => {
  const presets = getPresetPlatformProfiles('u1');
  const fb = presets.find((p) => p.id === 'facebook');
  const ig = presets.find((p) => p.id === 'instagram');
  const yt = presets.find((p) => p.id === 'youtube');
  const tt = presets.find((p) => p.id === 'tiktok');

  // Static / non-video formats -> true
  for (const fmt of [
    'text_photo',
    'carousel_album',
    'photo_carousel',
    'community_post',
    'ig_carousel',
    'single_post',
    'thread_series',
    'text_with_image',
    'digest_post',
    'quick_update',
    'poll_post',
    'oa_article',
    'short_notice',
    'static_image',
    'infographic'
  ]) {
    assert.equal(isNonVideoContentFormat(fmt, fb), true, `Expected non-video for ${fmt}`);
  }

  // Video formats -> false
  for (const [fmt, plat] of [
    ['reels', fb],
    ['short_vertical', tt],
    ['long_video', yt],
    ['shorts_vertical', yt],
    ['ig_reels', ig],
    ['storytelling_video', tt],
    ['zalo_video', null],
    ['', fb],
    [undefined, fb]
  ] as const) {
    assert.equal(isNonVideoContentFormat(fmt, plat), false, `Expected video-eligible for ${String(fmt)}`);
  }
});

test('sanitizeIncomingDurationPolicy and in-memory migrations safely normalize & strip invalid fields', () => {
  assert.equal(sanitizeIncomingDurationPolicy(null), null);
  assert.equal(sanitizeIncomingDurationPolicy({ preset: 'auto' }), null);
  assert.equal(sanitizeIncomingDurationPolicy({ preset: 'unknown_hack' }), null);

  const sanitizedFast = sanitizeIncomingDurationPolicy({
    preset: 'fast_25_40',
    minSec: 9999, // tampered number should be ignored and recalculated from SSoT
    source: 'item_override'
  });
  assert.ok(sanitizedFast);
  assert.equal(sanitizedFast.minSec, 25);
  assert.equal(sanitizedFast.maxSec, 40);
  assert.equal(sanitizedFast.source, 'item_override');

  const sanitizedCustom = sanitizeIncomingDurationPolicy({
    preset: 'custom',
    targetSec: 500, // clamped to 300
    source: 'channel_default'
  });
  assert.ok(sanitizedCustom);
  assert.equal(sanitizedCustom.targetSec, 300);
  assert.equal(sanitizedCustom.shouldRecommendMultiPart, true);

  // In-memory migrations preserve valid fields and strip stale customSec when preset !== 'custom'
  const baseProfile = createDefaultChannelProfile();
  const migratedCh = migrateChannelInMemory(
    {
      id: 'ch_1',
      ownerId: 'u1',
      name: 'Test Channel',
      platformId: 'facebook',
      profile: {
        ...baseProfile,
        targetDurationPreset: 'fast_25_40',
        targetDurationCustomSec: 90
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    'u1'
  );
  assert.equal(migratedCh.profile.targetDurationPreset, 'fast_25_40');
  assert.equal(migratedCh.profile.targetDurationCustomSec, undefined);

  const migratedCustomCh = migrateChannelInMemory(
    {
      id: 'ch_2',
      ownerId: 'u1',
      name: 'Test Custom Channel',
      platformId: 'facebook',
      profile: {
        ...baseProfile,
        targetDurationPreset: 'custom',
        targetDurationCustomSec: 999
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    'u1'
  );
  assert.equal(migratedCustomCh.profile.targetDurationPreset, 'custom');
  assert.equal(migratedCustomCh.profile.targetDurationCustomSec, 300);

  const migratedItem = migrateCalendarItemInMemory(
    {
      id: 'item_1',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 1,
      pillar: 'Drama',
      topic: 'Test topic',
      formatId: 'reels',
      goal: 'reach',
      status: 'idea',
      targetDurationPreset: 'custom',
      targetDurationCustomSec: 5,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    'u1'
  );
  assert.equal(migratedItem.targetDurationPreset, 'custom');
  assert.equal(migratedItem.targetDurationCustomSec, 15);
});
