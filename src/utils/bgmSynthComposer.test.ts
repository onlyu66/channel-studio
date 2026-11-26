import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BGM_GROOVE_OPTIONS,
  composeBgmArrangement,
  deriveBgmSynthProfileFromPayload,
  encodeStereoPcmToWavBytes
} from './bgmSynthComposer';

test('deriveBgmSynthProfileFromPayload detects all 8 musical grooves from prompt/mood and respects manual override', () => {
  assert.equal(BGM_GROOVE_OPTIONS.length, 9); // auto + 8 styles

  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Upbeat lo-fi hip hop with light synth melodies',
      bpm: 112,
      mood: 'Tích cực',
      ducking_gain: 0.2
    }).groove,
    'lofi-corporate'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Calm ambient piano pad',
      bpm: 72,
      mood: 'Thư giãn',
      ducking_gain: 0.15
    }).groove,
    'ambient-pad'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Energetic synthwave pulse',
      bpm: 128,
      mood: 'Mạnh mẽ',
      ducking_gain: 0.2
    }).groove,
    'driving-synth'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Hard dark trap 808 drill beat',
      bpm: 140,
      mood: 'Kịch tính',
      ducking_gain: 0.2
    }).groove,
    'trap-modern'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Sunny tropical house dance vlog beat',
      bpm: 124,
      mood: 'Sôi động',
      ducking_gain: 0.2
    }).groove,
    'house-upbeat'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Emotional cinematic orchestral strings storytelling',
      bpm: 92,
      mood: 'Cảm xúc',
      ducking_gain: 0.2
    }).groove,
    'cinematic-epic'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Warm acoustic guitar indie folk podcast bed',
      bpm: 102,
      mood: 'Gần gũi',
      ducking_gain: 0.2
    }).groove,
    'acoustic-folk'
  );
  assert.equal(
    deriveBgmSynthProfileFromPayload({
      lyria_prompt_en: 'Playful groovy funk pop disco beat',
      bpm: 118,
      mood: 'Vui tươi',
      ducking_gain: 0.2
    }).groove,
    'funk-pop'
  );

  // Manual override always takes precedence over prompt text
  assert.equal(
    deriveBgmSynthProfileFromPayload(
      {
        lyria_prompt_en: 'Calm ambient pad',
        bpm: 70,
        mood: 'Thư giãn',
        ducking_gain: 0.2
      },
      'trap-modern'
    ).groove,
    'trap-modern'
  );
});

test('composeBgmArrangement generates genuinely distinct keys, progressions, drums, and melodies across variations and prompts', () => {
  const basePayload = {
    lyria_prompt_en: 'Upbeat lo-fi hip hop with light synth melodies, instrumental only',
    bpm: 112,
    mood: 'Tích cực',
    ducking_gain: 0.2
  };

  // Deterministic for identical seed
  const detA = composeBgmArrangement({
    payload: basePayload,
    durationSec: 30,
    variationSeed: 123456,
    variationNumber: 1
  });
  const detB = composeBgmArrangement({
    payload: basePayload,
    durationSec: 30,
    variationSeed: 123456,
    variationNumber: 1
  });
  assert.deepEqual(detA, detB);

  // Across 6 consecutive variations of the same prompt, we must get multiple distinct arrangements (never stuck on 1 beat!)
  const signatures = new Set<string>();
  const melodyFingerprints = new Set<string>();
  const drumPatterns = new Set<string>();
  const keys = new Set<string>();

  for (let v = 1; v <= 6; v++) {
    const plan = composeBgmArrangement({
      payload: basePayload,
      durationSec: 30,
      variationNumber: v
    });
    signatures.add(`${plan.keyName}|${plan.progressionName}|${plan.drumPatternName}`);
    melodyFingerprints.add(plan.melodySteps.map((m) => `${m.step}:${m.midi}`).join(','));
    drumPatterns.add(plan.drumPatternName);
    keys.add(plan.keyName);

    // Every arrangement has Intro -> Groove -> Hook -> Outro structure for 30s
    const sections = new Set(plan.bars.map((b) => b.section));
    assert.ok(sections.has('intro'), '30s arrangement should have intro section');
    assert.ok(sections.has('groove'), '30s arrangement should have groove section');
    assert.ok(sections.has('hook'), '30s arrangement should have hook section');
    assert.ok(sections.has('outro'), '30s arrangement should have outro section');
    assert.ok(plan.bars.some((b) => b.hasFill), 'non-ambient groove should include bar fills');
  }

  assert.ok(signatures.size >= 4, `Expected >= 4 distinct harmonic/drum combos, got ${signatures.size}`);
  assert.ok(melodyFingerprints.size >= 5, `Expected >= 5 distinct melodies, got ${melodyFingerprints.size}`);
  assert.ok(drumPatterns.size >= 2, `Expected >= 2 distinct drum patterns, got ${drumPatterns.size}`);
  assert.ok(keys.size >= 3, `Expected >= 3 distinct musical keys, got ${keys.size}`);
});

test('encodeStereoPcmToWavBytes produces valid 2-channel 16-bit RIFF/WAVE header and sample payload', () => {
  const left = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
  const right = new Float32Array([0.25, -0.25, 0.75, -0.75, 0]);
  const bytes = encodeStereoPcmToWavBytes(left, right, 24000);

  assert.equal(bytes.byteLength, 44 + 5 * 2 * 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 2); // Stereo (2 channels)
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint16(34, true), 16); // 16-bit
});
