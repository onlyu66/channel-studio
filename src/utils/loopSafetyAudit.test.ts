import test from 'node:test';
import assert from 'node:assert/strict';
import { foldMidiIntoRange } from './bgmSynthComposer';
import {
  buildWavHeader,
  extractPcmDataFromWav,
  measureWavDurationFromBytes
} from './manifestAndSrtBuilder';
import { extractMonoPcmFromWavBytes } from './phonicDialogueStudio';
import { canonicalJsonStringify, sortJsonKeysCanonical, stripEmptyValues } from './contextBuilder';
import {
  buildGoogleSessionBroadcastSignature,
  computeGoogleSessionStatus
} from '../services/googleDriveService';
import { computeChangedChannelFields } from '../lib/data/schemas';
import type { Channel } from '../types/domain';

test('foldMidiIntoRange terminates immediately on non-finite and extreme MIDI inputs', () => {
  assert.equal(foldMidiIntoRange(Number.POSITIVE_INFINITY), 60);
  assert.equal(foldMidiIntoRange(Number.NEGATIVE_INFINITY), 60);
  assert.equal(foldMidiIntoRange(Number.NaN), 60);
  assert.equal(foldMidiIntoRange(64, 52, 74), 64);

  const huge = foldMidiIntoRange(1e12, 52, 74);
  assert.ok(Number.isFinite(huge) && huge >= 52 && huge <= 74);

  const tiny = foldMidiIntoRange(-1e12, 52, 74);
  assert.ok(Number.isFinite(tiny) && tiny >= 52 && tiny <= 74);

  assert.equal(foldMidiIntoRange(86, 52, 74), 74);
  assert.equal(foldMidiIntoRange(40, 52, 74), 52);
});

test('WAV parsers terminate safely within chunk ceiling on malformed RIFF buffers with 10,000 empty chunks', () => {
  // Construct a synthetic RIFF/WAVE file with 10,000 zero-size "JUNK" chunks and no data chunk
  const chunkCount = 10000;
  const buf = new Uint8Array(12 + chunkCount * 8);
  const view = new DataView(buf.buffer);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, buf.byteLength - 8, true);
  buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE

  for (let i = 0; i < chunkCount; i++) {
    const off = 12 + i * 8;
    buf.set([0x4a, 0x55, 0x4e, 0x4b], off); // JUNK
    view.setUint32(off + 4, 0, true); // size = 0
  }

  const startedAt = Date.now();
  const meta = measureWavDurationFromBytes(buf);
  const extracted = extractPcmDataFromWav(buf);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(meta.valid, true);
  assert.ok(extracted.pcmData instanceof Uint8Array);
  assert.ok(elapsedMs < 500, `Expected fast bounded scan, took ${elapsedMs}ms`);

  // phonicDialogueStudio decoder should also stop cleanly and report missing data chunk
  assert.throws(
    () => extractMonoPcmFromWavBytes(buf),
    /data chunk/i
  );

  // Confirm valid WAV still parses accurately
  const pcm = new Uint8Array(4800); // 0.1s @ 24kHz mono 16-bit
  const header = buildWavHeader({ dataByteLength: pcm.byteLength, sampleRate: 24000, numChannels: 1, bitsPerSample: 16 });
  const validWav = new Uint8Array(header.byteLength + pcm.byteLength);
  validWav.set(header, 0);
  validWav.set(pcm, header.byteLength);
  const validMeta = measureWavDurationFromBytes(validWav);
  assert.equal(validMeta.valid, true);
  assert.equal(validMeta.dataByteLength, 4800);
  assert.equal(validMeta.durationSec, 0.1);
});

test('sortJsonKeysCanonical and stripEmptyValues guard against circular references and deep recursion', () => {
  const circularObj: Record<string, unknown> = { b: 'ok', a: '' };
  circularObj.self = circularObj;

  const sorted = sortJsonKeysCanonical(circularObj) as Record<string, unknown>;
  assert.equal(sorted.b, 'ok');
  assert.deepEqual(sorted.self, {});

  const stripped = stripEmptyValues(circularObj) as Record<string, unknown>;
  assert.equal(stripped.b, 'ok');
  assert.equal('a' in stripped, false);
  assert.equal('self' in stripped, false);

  const circularArr: unknown[] = ['keep'];
  circularArr.push(circularArr);
  assert.doesNotThrow(() => canonicalJsonStringify(circularArr));
  assert.deepEqual(stripEmptyValues(circularArr), ['keep']);

  // Deeply nested object (> 60 levels) must not overflow the stack
  let deep: Record<string, unknown> = { leaf: 'val' };
  for (let i = 0; i < 65; i++) {
    deep = { child: deep };
  }
  assert.doesNotThrow(() => sortJsonKeysCanonical(deep));
  assert.doesNotThrow(() => stripEmptyValues(deep));
});

test('Google Drive session broadcast signature stays stable when expired so 10s tick stops re-render spam', () => {
  const expiredAtT1 = computeGoogleSessionStatus({
    token: null,
    expiryMs: 0,
    hadPreviousSession: true,
    nowMs: 1_000_000
  });
  const expiredAtT2 = computeGoogleSessionStatus({
    token: null,
    expiryMs: 0,
    hadPreviousSession: true,
    nowMs: 1_010_000
  });
  assert.equal(
    buildGoogleSessionBroadcastSignature(expiredAtT1),
    buildGoogleSessionBroadcastSignature(expiredAtT2)
  );

  // Active -> expiring_soon transition MUST change signature so UI warns immediately
  const activeStatus = computeGoogleSessionStatus({
    token: 'tok_123',
    expiryMs: 2_000_000,
    hadPreviousSession: true,
    nowMs: 1_000_000
  });
  const expiringSoonStatus = computeGoogleSessionStatus({
    token: 'tok_123',
    expiryMs: 2_000_000,
    hadPreviousSession: true,
    nowMs: 1_850_000
  });
  assert.notEqual(
    buildGoogleSessionBroadcastSignature(activeStatus),
    buildGoogleSessionBroadcastSignature(expiringSoonStatus)
  );
});

test('computeChangedChannelFields ignores updatedAt-only changes to prevent auto-save feedback loops', () => {
  const baseChannel: Channel = {
    id: 'ch_test',
    ownerId: 'uid_1',
    name: 'Test Channel',
    platformId: 'tiktok',
    channelType: 'Kênh tiêu chuẩn',
    status: 'active',
    profile: {
      niche: 'Gia đình',
      targetAudience: '25-45',
      contentLanguage: 'Tiếng Việt',
      toneAndVoice: 'Ấm áp',
      competitors: ['A'],
      scaleConditions: { signals: ['B'] }
    } as unknown as Channel['profile'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };

  const onlyTimestampChanged: Channel = {
    ...baseChannel,
    updatedAt: '2026-12-10T21:00:00.000Z'
  };

  assert.equal(computeChangedChannelFields(baseChannel, onlyTimestampChanged), null);

  const nameChanged: Channel = {
    ...baseChannel,
    name: 'Renamed Channel',
    updatedAt: '2026-12-10T21:00:00.000Z'
  };
  const diff = computeChangedChannelFields(baseChannel, nameChanged);
  assert.ok(diff !== null && diff.name === 'Renamed Channel');
});
