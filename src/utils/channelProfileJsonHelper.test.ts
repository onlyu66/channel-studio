import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChannelProfileAiEditPrompt,
  diffChannelProfileImport,
  exportChannelProfileToJson,
  mergeChannelProfileImport,
  parseChannelProfileImportJson
} from './channelProfileJsonHelper';
import { ALL_CONTENT_GENRE_IDS } from '../config/contentGenres.config';
import { ALL_VIDEO_DURATION_PRESETS } from '../config/durationPresets';
import type { ChannelProfile } from '../types/domain';

function makeSampleProfile(overrides?: Partial<ChannelProfile>): ChannelProfile {
  return {
    niche: 'Tài chính cá nhân thực chiến cho dân văn phòng',
    audience: 'Nhân viên văn phòng 24-35 tuổi tại thành phố lớn',
    tone: 'Thực tế, sắc bén, gần gũi',
    contentLanguage: 'Tiếng Việt',
    contentGenre: 'tips_howto',
    contentGenreNotes: 'Mở đầu bằng con số cụ thể, không nói đạo lý chung chung.',
    goals90d: 'Đạt 10.000 lượt theo dõi tự nhiên và 30 video chuẩn chất lượng',
    monetization: 'Khóa học online & tư vấn 1-1',
    targetDurationPreset: 'standard_45_75',
    competitors: ['Kênh Tài Chính A', 'https://youtube.com/@taichinhb'],
    resources: {
      hoursPerWeek: 12,
      adBudget: '2 triệu/tháng',
      tools: 'iPhone 15 + CapCut',
      showFace: true
    },
    scaleConditions: {
      minWeeks: 8,
      minWinningFormats: 3,
      maxHoursPerContent: 2.5,
      signals: ['Tỷ lệ giữ chân > 45%', 'Có ít nhất 5 bình luận hỏi chuyên sâu mỗi bài']
    },
    enableDriveMetadataPrefix: true,
    styleLock: {
      enabled: true,
      styleNameVi: 'Ánh sáng phòng làm việc ấm 3200K',
      visualStyleEn: 'Warm clean modern home office, 35mm natural light',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    ...overrides
  };
}

test('Round-trip Export -> Parse -> Merge preserves untouched fields, nested objects, styleLock, and Drive pref', () => {
  const original = makeSampleProfile();
  const exportedJson = exportChannelProfileToJson(original);
  const exportedObj = JSON.parse(exportedJson) as Record<string, unknown>;

  // Export excludes internal/system fields & omits targetDurationCustomSec when preset !== 'custom'
  assert.equal('styleLock' in exportedObj, false);
  assert.equal('enableDriveMetadataPrefix' in exportedObj, false);
  assert.equal('targetDurationCustomSec' in exportedObj, false);
  assert.equal(exportedObj.niche, original.niche);
  assert.equal(exportedObj.contentGenre, 'tips_howto');
  assert.equal(exportedObj.targetDurationPreset, 'standard_45_75');

  // Partial edit simulating external AI updating only a few fields + partial nested objects
  const partialAiJson = JSON.stringify({
    niche: 'Tối ưu dòng tiền & đầu tư ETF cho người bận rộn',
    contentGenre: 'storytelling_doc',
    resources: {
      hoursPerWeek: 16
    },
    scaleConditions: {
      signals: ['Tỷ lệ lưu bài > 4%', 'Đều lịch 4 tuần liên tiếp']
    }
  });

  const parsed = parseChannelProfileImportJson(partialAiJson, {
    currentPreset: original.targetDurationPreset
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.ignoredUnknownKeys, []);
  assert.deepEqual(parsed.updatedKeys, [
    'niche',
    'contentGenre',
    'resources',
    'scaleConditions'
  ]);

  const merged = mergeChannelProfileImport(original, parsed.patch);
  // Updated fields match 100%
  assert.equal(merged.niche, 'Tối ưu dòng tiền & đầu tư ETF cho người bận rộn');
  assert.equal(merged.contentGenre, 'storytelling_doc');
  assert.equal(merged.resources.hoursPerWeek, 16);
  assert.deepEqual(merged.scaleConditions.signals, [
    'Tỷ lệ lưu bài > 4%',
    'Đều lịch 4 tuần liên tiếp'
  ]);

  // Untouched fields & nested siblings preserved 100%
  assert.equal(merged.audience, original.audience);
  assert.equal(merged.tone, original.tone);
  assert.equal(merged.goals90d, original.goals90d);
  assert.equal(merged.targetDurationPreset, 'standard_45_75');
  assert.equal(merged.resources.adBudget, '2 triệu/tháng');
  assert.equal(merged.resources.tools, 'iPhone 15 + CapCut');
  assert.equal(merged.resources.showFace, true);
  assert.equal(merged.scaleConditions.minWeeks, 8);
  assert.equal(merged.scaleConditions.minWinningFormats, 3);
  assert.equal(merged.scaleConditions.maxHoursPerContent, 2.5);
  assert.deepEqual(merged.competitors, original.competitors);

  // Protected internal fields untouched
  assert.deepEqual(merged.styleLock, original.styleLock);
  assert.equal(merged.enableDriveMetadataPrefix, true);
});

test('buildChannelProfileAiEditPrompt includes channel meta, valid enum lists, current JSON, and user edit placeholder', () => {
  const profile = makeSampleProfile({
    targetDurationPreset: 'custom',
    targetDurationCustomSec: 95
  });
  const prompt = buildChannelProfileAiEditPrompt(profile, {
    name: 'Kênh Tài Chính Thực Chiến',
    platform: 'TikTok'
  });

  assert.match(prompt, /Tên kênh: Kênh Tài Chính Thực Chiến/);
  assert.match(prompt, /Nền tảng: TikTok/);
  for (const genreId of ALL_CONTENT_GENRE_IDS) {
    assert.ok(prompt.includes(`"${genreId}"`), `Missing contentGenre enum ${genreId}`);
  }
  for (const presetId of ALL_VIDEO_DURATION_PRESETS) {
    assert.ok(prompt.includes(`"${presetId}"`), `Missing targetDurationPreset enum ${presetId}`);
  }
  assert.match(prompt, /15 đến 300/);
  assert.ok(prompt.includes('"targetDurationCustomSec": 95'));
  assert.ok(prompt.includes(exportChannelProfileToJson(profile)));
  // Upgraded prompt quality & syntax rules
  assert.ok(prompt.includes('Markdown (`**`, `#`)'));
  assert.ok(prompt.includes('`goals90d`, `contentGenreNotes`'));
  assert.ok(prompt.includes('`targetDurationPreset` với `goals90d`'));
  assert.ok(prompt.includes('`"auto"`'));
  assert.ok(prompt.includes("nháy đơn `'...'` hoặc escape `\\\"`"));
  assert.ok(prompt.includes('vẫn để nguyên `[NHẬP YÊU CẦU TẠI ĐÂY]`'));
  assert.ok(prompt.trim().endsWith('Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'));
});

test('parseChannelProfileImportJson prioritizes markdown code fence even when prose before fence contains { ... }, and falls back to balanced braces when no fence', () => {
  // 1. Prose before fence contains curly braces `{placeholder}` and `{invalid: json}` -> MUST still extract the fence cleanly
  const aiResponseWithBracesInProse = [
    'Chào bạn! Mình đã tối ưu theo mẫu {tên_kênh} và thay đổi {giọng_văn} cho sắc nét hơn:',
    '',
    '```json',
    '{',
    '  "niche": "Phim ngắn gia đình kịch tính có cú lật",',
    '  "contentGenre": "short_film_drama"',
    '}',
    '```',
    '',
    'Chúc kênh {của bạn} sớm lên xu hướng!'
  ].join('\n');

  const parsedFence = parseChannelProfileImportJson(aiResponseWithBracesInProse);
  assert.equal(parsedFence.ok, true);
  assert.equal(parsedFence.patch.niche, 'Phim ngắn gia đình kịch tính có cú lật');
  assert.equal(parsedFence.patch.contentGenre, 'short_film_drama');

  // 2. Unlabeled ``` fence also prioritized
  const unlabeledFence = 'Gợi ý mới {nháp}:\n```\n{"tone": "Trầm ấm, tự sự"}\n```';
  const parsedUnlabeled = parseChannelProfileImportJson(unlabeledFence);
  assert.equal(parsedUnlabeled.ok, true);
  assert.equal(parsedUnlabeled.patch.tone, 'Trầm ấm, tự sự');

  // 3. No code fence -> balanced brace fallback skips invalid `{ghi chú}` and extracts valid JSON object
  const proseWithoutFence =
    'Dưới đây là bản cập nhật {như yêu cầu}: {"audience": "Phụ huynh 30-45 tuổi", "tone": "Gần gũi, có {điểm nhấn}"} — hy vọng hữu ích!';
  const parsedFallback = parseChannelProfileImportJson(proseWithoutFence);
  assert.equal(parsedFallback.ok, true);
  assert.equal(parsedFallback.patch.audience, 'Phụ huynh 30-45 tuổi');
  assert.equal(parsedFallback.patch.tone, 'Gần gũi, có {điểm nhấn}');
});

test('parseChannelProfileImportJson unwraps { profile }, protects system/unknown keys, clamps/validates enums, and returns Vietnamese errors on invalid input', () => {
  const wrappedInput = JSON.stringify({
    id: 'hack_id',
    ownerId: 'hack_owner',
    userId: 'hack_user',
    name: 'Tên bị sửa lén',
    platform: 'youtube',
    platformId: 'youtube',
    createdAt: '2020-01-01',
    updatedAt: '2020-01-01',
    profile: {
      id: 'nested_sys_id',
      styleLock: { enabled: false },
      enableDriveMetadataPrefix: false,
      unknownAiBonus: 'drop me',
      niche: '  Ngách sạch  ',
      contentGenre: 'non_existent_genre',
      contentGenreNotes: 'A'.repeat(650),
      targetDurationPreset: 'custom',
      targetDurationCustomSec: 999,
      resources: {
        hoursPerWeek: 250,
        showFace: 'false',
        secretExtra: 123
      }
    }
  });

  const parsed = parseChannelProfileImportJson(wrappedInput);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.patch.niche, 'Ngách sạch');
  assert.equal(parsed.patch.contentGenre, undefined);
  assert.equal(parsed.patch.contentGenreNotes?.length, 600);
  assert.equal(parsed.patch.targetDurationPreset, 'custom');
  assert.equal(parsed.patch.targetDurationCustomSec, 300);
  assert.equal(parsed.patch.resources?.hoursPerWeek, 168);
  assert.equal(parsed.patch.resources?.showFace, false);

  for (const protectedKey of [
    'id',
    'ownerId',
    'userId',
    'name',
    'platform',
    'platformId',
    'createdAt',
    'updatedAt',
    'styleLock',
    'enableDriveMetadataPrefix',
    'unknownAiBonus',
    'resources.secretExtra'
  ]) {
    assert.ok(
      parsed.ignoredUnknownKeys.includes(protectedKey),
      `Expected ${protectedKey} in ignoredUnknownKeys, got ${JSON.stringify(parsed.ignoredUnknownKeys)}`
    );
  }
  assert.ok(parsed.normalizedNotes.length >= 4);

  // Lower bound clamp 5 -> 15
  const clampedLow = parseChannelProfileImportJson(
    JSON.stringify({ targetDurationPreset: 'custom', targetDurationCustomSec: 5 })
  );
  assert.equal(clampedLow.ok, true);
  assert.equal(clampedLow.patch.targetDurationCustomSec, 15);
  assert.ok(clampedLow.normalizedNotes.some((n) => n.includes('15s')));

  // Invalid inputs produce clear Vietnamese errors
  const emptyRes = parseChannelProfileImportJson('   ');
  assert.equal(emptyRes.ok, false);
  assert.ok(emptyRes.errorVi && emptyRes.errorVi.includes('trống'));

  const syntaxErr = parseChannelProfileImportJson('{ "niche": "thiếu ngoặc" ');
  assert.equal(syntaxErr.ok, false);
  assert.ok(syntaxErr.errorVi && /cú pháp|JSON/i.test(syntaxErr.errorVi));

  const arrayErr = parseChannelProfileImportJson('["a", "b"]');
  assert.equal(arrayErr.ok, false);
  assert.ok(arrayErr.errorVi && arrayErr.errorVi.includes('Object'));
});

test('Edge-case #1: targetDurationPreset <-> targetDurationCustomSec sync on partial merge (custom-only update & leaving custom)', () => {
  // Case A: Channel is already 'custom' (60s) and AI sends ONLY { "targetDurationCustomSec": 90 }
  const customChannel = makeSampleProfile({
    targetDurationPreset: 'custom',
    targetDurationCustomSec: 60
  });
  const parsedOnlySec = parseChannelProfileImportJson('{ "targetDurationCustomSec": 90 }', {
    currentPreset: customChannel.targetDurationPreset
  });
  assert.equal(parsedOnlySec.ok, true);
  assert.equal(parsedOnlySec.patch.targetDurationPreset, undefined);
  assert.equal(parsedOnlySec.patch.targetDurationCustomSec, 90);
  assert.deepEqual(parsedOnlySec.normalizedNotes, []);

  const mergedOnlySec = mergeChannelProfileImport(customChannel, parsedOnlySec.patch);
  assert.equal(mergedOnlySec.targetDurationPreset, 'custom');
  assert.equal(mergedOnlySec.targetDurationCustomSec, 90);

  const diffsOnlySec = diffChannelProfileImport(customChannel, parsedOnlySec.patch);
  assert.equal(diffsOnlySec.length, 1);
  assert.equal(diffsOnlySec[0].field, 'targetDurationCustomSec');
  assert.equal(diffsOnlySec[0].before, '60s');
  assert.equal(diffsOnlySec[0].after, '90s');

  // Case B: Switching from 'custom' (150s) to 'fast_25_40' WITH "targetDurationCustomSec": null -> clears customSec & zero noisy notes
  const custom150Channel = makeSampleProfile({
    targetDurationPreset: 'custom',
    targetDurationCustomSec: 150
  });
  const parsedLeaveCustom = parseChannelProfileImportJson(
    JSON.stringify({
      targetDurationPreset: 'fast_25_40',
      targetDurationCustomSec: null
    }),
    { currentPreset: custom150Channel.targetDurationPreset }
  );
  assert.equal(parsedLeaveCustom.ok, true);
  assert.equal(parsedLeaveCustom.patch.targetDurationPreset, 'fast_25_40');
  assert.equal(parsedLeaveCustom.patch.targetDurationCustomSec, undefined);
  assert.deepEqual(
    parsedLeaveCustom.normalizedNotes,
    [],
    'null targetDurationCustomSec when leaving custom should be ignored silently'
  );

  const mergedLeaveCustom = mergeChannelProfileImport(custom150Channel, parsedLeaveCustom.patch);
  assert.equal(mergedLeaveCustom.targetDurationPreset, 'fast_25_40');
  assert.equal(mergedLeaveCustom.targetDurationCustomSec, undefined);
  assert.equal('targetDurationCustomSec' in mergedLeaveCustom, false);

  const diffsLeaveCustom = diffChannelProfileImport(custom150Channel, parsedLeaveCustom.patch);
  assert.deepEqual(
    diffsLeaveCustom.map((d) => d.field),
    ['targetDurationPreset', 'targetDurationCustomSec']
  );

  // Case C: Switching from 'standard_45_75' (no customSec) to 'custom' without sending targetDurationCustomSec -> initializes 60s
  const standardChannel = makeSampleProfile({ targetDurationPreset: 'standard_45_75' });
  const parsedEnterCustom = parseChannelProfileImportJson('{ "targetDurationPreset": "custom" }', {
    currentPreset: standardChannel.targetDurationPreset
  });
  const mergedEnterCustom = mergeChannelProfileImport(standardChannel, parsedEnterCustom.patch);
  assert.equal(mergedEnterCustom.targetDurationPreset, 'custom');
  assert.equal(mergedEnterCustom.targetDurationCustomSec, 60);
});

test('Edge-case #2: competitors & scaleConditions.signals split strictly by newline + strip bullets without splitting on Vietnamese commas', () => {
  const input = JSON.stringify({
    competitors: '- Kênh A, chuyên phân tích tài chính\n* Kênh B, review thực tế, không PR\n• Kênh C',
    scaleConditions: {
      signals: '- Giữ chân > 50%, có bình luận tranh luận\n• Doanh thu ổn định, tối thiểu 3 tháng'
    }
  });

  const parsed = parseChannelProfileImportJson(input);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.patch.competitors, [
    'Kênh A, chuyên phân tích tài chính',
    'Kênh B, review thực tế, không PR',
    'Kênh C'
  ]);
  assert.deepEqual(parsed.patch.scaleConditions?.signals, [
    'Giữ chân > 50%, có bình luận tranh luận',
    'Doanh thu ổn định, tối thiểu 3 tháng'
  ]);
  assert.equal(parsed.normalizedNotes.length, 2);
});

test('diffChannelProfileImport lists ONLY real changes and emits zero false positives for identical or auto/undefined equivalents', () => {
  const profile = makeSampleProfile({
    contentGenre: undefined,
    targetDurationPreset: undefined
  });

  // Importing clean export of itself produces 0 diffs (even though export sets 'auto_from_profile' & 'auto')
  const selfJson = exportChannelProfileToJson(profile);
  const parsedSelf = parseChannelProfileImportJson(selfJson, {
    currentPreset: profile.targetDurationPreset
  });
  assert.equal(parsedSelf.ok, true);
  const selfDiffs = diffChannelProfileImport(profile, parsedSelf.patch);
  assert.deepEqual(selfDiffs, []);

  // Changing exactly 2 fields (1 top-level, 1 nested) yields exactly 2 diff rows
  const parsedTwo = parseChannelProfileImportJson(
    JSON.stringify({
      tone: 'Hài hước, châm biếm nhẹ',
      niche: profile.niche, // unchanged
      resources: {
        hoursPerWeek: profile.resources.hoursPerWeek, // unchanged
        showFace: false // changed
      }
    })
  );
  const twoDiffs = diffChannelProfileImport(profile, parsedTwo.patch);
  assert.deepEqual(
    twoDiffs.map((d) => d.field),
    ['tone', 'resources.showFace']
  );
  assert.equal(twoDiffs[0].before, profile.tone);
  assert.equal(twoDiffs[0].after, 'Hài hước, châm biếm nhẹ');
  assert.equal(twoDiffs[1].before, 'Có');
  assert.equal(twoDiffs[1].after, 'Không');
});
