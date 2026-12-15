import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STYLE_LOCK_FIELD_LIMITS,
  STYLE_LOCK_ROUNDTRIP_KEYS,
  buildStyleLockAiEditPrompt,
  diffStyleLockImport,
  exportStyleLockToJson,
  mergeStyleLockImport,
  parseStyleLockImportJson
} from './styleLockJsonHelper';
import type { ChannelStyleLock } from '../types/domain';

function makeSampleStyleLock(overrides?: Partial<ChannelStyleLock>): ChannelStyleLock {
  return {
    enabled: true,
    styleNameVi: 'Điện ảnh gia đình ấm 35mm',
    visualStyleEn: 'Photorealistic cinematic storytelling, natural skin texture, grounded Vietnamese home',
    cameraLensEn: '35mm prime film lens, shallow depth of field, subtle organic grain',
    lightingColorGradeEn: 'Warm 3200K tungsten key light, soft cool ambient fill, warm-teal grade',
    negativeStyleEn: 'cartoon, anime, 3D CGI plastic skin, oversaturated neon',
    styleAnchorLocalKey: 'style_anchor_ch_001',
    styleAnchorDriveFileId: 'drive_file_abc123',
    styleAnchorDriveUrl: 'https://drive.google.com/file/d/drive_file_abc123/view',
    styleAnchorMimeType: 'image/png',
    styleAnchorLabel: 'STYLE_ANCHOR_MAIN',
    updatedAt: '2026-05-01T09:00:00.000Z',
    ...overrides
  };
}

test('Round-trip Export -> Parse -> Merge exports only 6 whitelist keys and preserves Style Anchor assets, Drive IDs, updatedAt, and untouched fields', () => {
  const original = makeSampleStyleLock();
  const exportedJson = exportStyleLockToJson(original);
  const exportedObj = JSON.parse(exportedJson) as Record<string, unknown>;

  // Export chỉ chứa đúng 6 key whitelist, không rò rỉ styleAnchor* hay updatedAt
  assert.deepEqual(Object.keys(exportedObj).sort(), [...STYLE_LOCK_ROUNDTRIP_KEYS].sort());
  assert.equal('styleAnchorLocalKey' in exportedObj, false);
  assert.equal('styleAnchorDriveFileId' in exportedObj, false);
  assert.equal('styleAnchorDriveUrl' in exportedObj, false);
  assert.equal('styleAnchorMimeType' in exportedObj, false);
  assert.equal('styleAnchorLabel' in exportedObj, false);
  assert.equal('updatedAt' in exportedObj, false);

  // Import lại bản export đầy đủ phải trả diff rỗng []
  const parsedSame = parseStyleLockImportJson(exportedJson);
  assert.equal(parsedSame.ok, true);
  assert.deepEqual(parsedSame.ignoredUnknownKeys, []);
  assert.deepEqual(parsedSame.normalizedNotes, []);
  assert.deepEqual(diffStyleLockImport(original, parsedSame.patch), []);

  // Import partial chỉ sửa 2 trường -> giữ nguyên 100% trường còn lại và toàn bộ dữ liệu ảnh/Drive
  const partialParsed = parseStyleLockImportJson(
    JSON.stringify({
      styleNameVi: 'Tài liệu phố đêm 50mm',
      cameraLensEn: '50mm anamorphic cinema lens, gentle halation'
    })
  );
  assert.equal(partialParsed.ok, true);
  assert.deepEqual(partialParsed.updatedKeys, ['styleNameVi', 'cameraLensEn']);

  const merged = mergeStyleLockImport(original, partialParsed.patch);
  assert.equal(merged.styleNameVi, 'Tài liệu phố đêm 50mm');
  assert.equal(merged.cameraLensEn, '50mm anamorphic cinema lens, gentle halation');
  assert.equal(merged.enabled, original.enabled);
  assert.equal(merged.visualStyleEn, original.visualStyleEn);
  assert.equal(merged.lightingColorGradeEn, original.lightingColorGradeEn);
  assert.equal(merged.negativeStyleEn, original.negativeStyleEn);
  // Bảo vệ tuyệt đối ảnh Neo / Drive / updatedAt
  assert.equal(merged.styleAnchorLocalKey, original.styleAnchorLocalKey);
  assert.equal(merged.styleAnchorDriveFileId, original.styleAnchorDriveFileId);
  assert.equal(merged.styleAnchorDriveUrl, original.styleAnchorDriveUrl);
  assert.equal(merged.styleAnchorMimeType, original.styleAnchorMimeType);
  assert.equal(merged.styleAnchorLabel, original.styleAnchorLabel);
  assert.equal(merged.updatedAt, original.updatedAt);
});

test('buildStyleLockAiEditPrompt embeds read-only channel context, 6 valid keys, current JSON, and final edit placeholder', () => {
  const original = makeSampleStyleLock();
  const prompt = buildStyleLockAiEditPrompt(original, {
    name: 'Kênh Tài Chính Thực Chiến',
    platform: 'YouTube Shorts',
    niche: 'Tài chính cá nhân & đầu tư cho người trẻ',
    contentGenre: 'storytelling_doc',
    tone: 'Sắc bén, gần gũi, dễ hiểu'
  });

  assert.ok(prompt.includes('Kênh Tài Chính Thực Chiến'));
  assert.ok(prompt.includes('YouTube Shorts'));
  assert.ok(prompt.includes('Tài chính cá nhân & đầu tư cho người trẻ'));
  assert.ok(prompt.includes('storytelling_doc'));
  assert.ok(prompt.includes('Sắc bén, gần gũi, dễ hiểu'));
  for (const key of STYLE_LOCK_ROUNDTRIP_KEYS) {
    assert.ok(prompt.includes(key), `Prompt must mention key ${key}`);
  }
  assert.equal(prompt.includes('style_anchor_ch_001'), false);
  assert.equal(prompt.includes('drive_file_abc123'), false);
  assert.equal(prompt.includes('Quy tắc riêng của kênh:'), false);
  assert.ok(prompt.includes("nháy đơn `'...'` hoặc escape `\\\"`"));
  assert.ok(prompt.includes('vẫn để nguyên `[NHẬP YÊU CẦU TẠI ĐÂY]`'));
  assert.ok(prompt.trim().endsWith('Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'));

  // contentGenreNotes nhiều dòng phải được chuẩn hóa thành 1 dòng và cắt gọn <= 250 ký tự
  const longMultilineNotes = 'Dòng 1: Ưu tiên tông ấm.\nDòng 2: Không neon.\n' + 'Z'.repeat(300);
  const promptWithNotes = buildStyleLockAiEditPrompt(original, {
    name: 'Kênh Tài Chính Thực Chiến',
    platform: 'YouTube Shorts',
    contentGenreNotes: longMultilineNotes
  });
  const notesLine = promptWithNotes
    .split('\n')
    .find((line) => line.startsWith('- Quy tắc riêng của kênh: '));
  assert.ok(notesLine, 'Expected single-line contentGenreNotes bullet in style lock prompt');
  assert.equal(notesLine.includes('\n'), false);
  assert.ok(notesLine.includes('Dòng 1: Ưu tiên tông ấm. Dòng 2: Không neon.'));
  assert.ok(notesLine.length - '- Quy tắc riêng của kênh: '.length <= 250);
});

test('parseStyleLockImportJson prioritizes markdown code fence over prose containing {braces}, supports balanced fallback, and reports Vietnamese errors', () => {
  const aiResponseWithBracesInProse = [
    'Mình đã chỉnh theo hướng {warm_cinematic} và thông số {lens: 35mm} cho phù hợp kênh của bạn:',
    '```json',
    JSON.stringify({
      styleNameVi: 'Phim nhựa ấm tối giản',
      lightingColorGradeEn: 'Soft golden hour backlight, muted shadows, Kodak 2383 LUT'
    }),
    '```',
    'Chúc bạn sản xuất video thật đều tay!'
  ].join('\n');

  const parsedFence = parseStyleLockImportJson(aiResponseWithBracesInProse);
  assert.equal(parsedFence.ok, true);
  assert.equal(parsedFence.patch.styleNameVi, 'Phim nhựa ấm tối giản');
  assert.equal(
    parsedFence.patch.lightingColorGradeEn,
    'Soft golden hour backlight, muted shadows, Kodak 2383 LUT'
  );

  // Fallback cân bằng { ... } khi không có code fence
  const noFenceText =
    'Đây là cấu hình đã chỉnh cho bạn: {"enabled": false, "cameraLensEn": "24mm wide documentary lens"} — dán vào app nhé.';
  const parsedBalanced = parseStyleLockImportJson(noFenceText);
  assert.equal(parsedBalanced.ok, true);
  assert.equal(parsedBalanced.patch.enabled, false);
  assert.equal(parsedBalanced.patch.cameraLensEn, '24mm wide documentary lens');

  // Các ca lỗi cú pháp / input trống / mảng gốc
  assert.equal(parseStyleLockImportJson('   ').ok, false);
  assert.ok((parseStyleLockImportJson('   ').errorVi || '').includes('trống'));

  const arrayErr = parseStyleLockImportJson('[{"styleNameVi": "A"}]');
  assert.equal(arrayErr.ok, false);
  assert.ok((arrayErr.errorVi || '').includes('Object'));

  const syntaxErr = parseStyleLockImportJson('```json\n{"styleNameVi": "Thiếu ngoặc"\n```');
  assert.equal(syntaxErr.ok, false);
  assert.ok((syntaxErr.errorVi || '').length > 5);
});

test('parseStyleLockImportJson unwraps { styleLock } and { profile: { styleLock } } and strictly blocks all Style Anchor / Drive / base64 / system keys', () => {
  const original = makeSampleStyleLock();

  // Dạng bọc 1 tầng { styleLock: { ... } }
  const wrapped1 = parseStyleLockImportJson(
    JSON.stringify({
      id: 'evil_ch',
      ownerId: 'evil_user',
      styleLock: {
        styleNameVi: 'Nhật ký đường phố đêm',
        styleAnchorLocalKey: 'hacked_local_key',
        styleAnchorDriveFileId: 'hacked_drive_id',
        styleAnchorDriveUrl: 'https://evil.example/a.png',
        styleAnchorMimeType: 'image/webp',
        styleAnchorLabel: 'HACKED',
        updatedAt: '2099-01-01T00:00:00.000Z',
        base64Data: 'data:image/png;base64,AAAA'
      }
    })
  );
  assert.equal(wrapped1.ok, true);
  assert.deepEqual(wrapped1.updatedKeys, ['styleNameVi']);
  for (const blocked of [
    'id',
    'ownerId',
    'styleAnchorLocalKey',
    'styleAnchorDriveFileId',
    'styleAnchorDriveUrl',
    'styleAnchorMimeType',
    'styleAnchorLabel',
    'updatedAt',
    'base64Data'
  ]) {
    assert.ok(
      wrapped1.ignoredUnknownKeys.includes(blocked),
      `Expected ${blocked} to be blocked in ignoredUnknownKeys`
    );
  }
  const merged1 = mergeStyleLockImport(original, wrapped1.patch);
  assert.equal(merged1.styleNameVi, 'Nhật ký đường phố đêm');
  assert.equal(merged1.styleAnchorLocalKey, original.styleAnchorLocalKey);
  assert.equal(merged1.styleAnchorDriveFileId, original.styleAnchorDriveFileId);
  assert.equal(merged1.styleAnchorDriveUrl, original.styleAnchorDriveUrl);
  assert.equal(merged1.styleAnchorMimeType, original.styleAnchorMimeType);
  assert.equal(merged1.styleAnchorLabel, original.styleAnchorLabel);
  assert.equal(merged1.updatedAt, original.updatedAt);

  // Dạng bọc 2 tầng { profile: { styleLock: { ... } } }
  const wrapped2 = parseStyleLockImportJson(
    JSON.stringify({
      platform: 'tiktok',
      profile: {
        niche: 'Không thuộc styleLock',
        styleLock: {
          enabled: false,
          visualStyleEn: 'Clean editorial studio lighting, crisp fabric texture'
        }
      }
    })
  );
  assert.equal(wrapped2.ok, true);
  assert.deepEqual(wrapped2.updatedKeys, ['enabled', 'visualStyleEn']);
  assert.ok(wrapped2.ignoredUnknownKeys.includes('platform'));
  assert.ok(wrapped2.ignoredUnknownKeys.includes('profile.niche'));
});

test('Normalization handles string booleans, multi-line bullets preserving commas, string[] arrays, length caps, and core visualStyleEn empty-value protection', () => {
  const original = makeSampleStyleLock();

  // 1. Boolean dạng chuỗi, multi-line bullet giữ dấu phẩy, mảng negativeStyleEn khử trùng, cắt độ dài
  const longName = 'A'.repeat(STYLE_LOCK_FIELD_LIMITS.styleNameVi + 40);
  const parsed = parseStyleLockImportJson(
    JSON.stringify({
      enabled: 'false',
      styleNameVi: longName,
      visualStyleEn:
        '- Photorealistic documentary, natural skin pores\n* Grounded Vietnamese cafe, soft morning window light\n• Subtle film halation',
      negativeStyleEn: ['anime', 'cartoon, CGI plastic', 'anime', 123, null]
    })
  );

  assert.equal(parsed.ok, true);
  assert.equal(parsed.patch.enabled, false);
  assert.equal(parsed.patch.styleNameVi?.length, STYLE_LOCK_FIELD_LIMITS.styleNameVi);
  assert.equal(
    parsed.patch.visualStyleEn,
    'Photorealistic documentary, natural skin pores, Grounded Vietnamese cafe, soft morning window light, Subtle film halation'
  );
  assert.equal(parsed.patch.negativeStyleEn, 'anime, cartoon, CGI plastic, 123');
  assert.ok(parsed.normalizedNotes.length >= 4);

  // 2. Bảo vệ trường cốt lõi visualStyleEn & styleNameVi trước "", whitespace, null, []
  for (const emptyCandidate of ['', '   ', null, []]) {
    const res = parseStyleLockImportJson(
      JSON.stringify({
        styleNameVi: emptyCandidate === '' || emptyCandidate === '   ' || emptyCandidate === null ? emptyCandidate : 'Tên hợp lệ',
        visualStyleEn: emptyCandidate,
        cameraLensEn: '',
        lightingColorGradeEn: null,
        negativeStyleEn: []
      })
    );
    assert.equal(res.ok, true);
    assert.equal('visualStyleEn' in res.patch, false, 'visualStyleEn must never be cleared');
    assert.ok(
      res.normalizedNotes.some((n) => n.startsWith('visualStyleEn:')),
      'Expected normalizedNotes entry explaining visualStyleEn protection'
    );
    // 3 trường tùy chọn vẫn được phép xóa rỗng về ""
    assert.equal(res.patch.cameraLensEn, '');
    assert.equal(res.patch.lightingColorGradeEn, '');
    assert.equal(res.patch.negativeStyleEn, '');

    const merged = mergeStyleLockImport(original, res.patch);
    assert.equal(merged.visualStyleEn, original.visualStyleEn);
    assert.equal(merged.cameraLensEn, '');
    assert.equal(merged.lightingColorGradeEn, '');
    assert.equal(merged.negativeStyleEn, '');
  }

  // enabled chuỗi không hợp lệ -> bỏ qua kèm ghi chú
  const badBool = parseStyleLockImportJson(JSON.stringify({ enabled: 'maybe' }));
  assert.equal(badBool.ok, true);
  assert.equal('enabled' in badBool.patch, false);
  assert.ok(badBool.normalizedNotes.some((n) => n.startsWith('enabled:')));
});

test('diffStyleLockImport treats undefined and empty string as equivalent on optional fields (zero false positives) and reports exact diffs', () => {
  // Hồ sơ cũ chưa có 3 trường tùy chọn (undefined)
  const legacyMinimalLock: ChannelStyleLock = {
    enabled: false,
    styleNameVi: 'Tối giản chuẩn kênh',
    visualStyleEn: 'Clean realistic studio look',
    updatedAt: '2026-05-01T00:00:00.000Z'
  };

  // Export sẽ xuất cameraLensEn: "", lightingColorGradeEn: "", negativeStyleEn: ""
  const exported = exportStyleLockToJson(legacyMinimalLock);
  const reparsed = parseStyleLockImportJson(exported);
  assert.equal(reparsed.ok, true);
  assert.deepEqual(
    diffStyleLockImport(legacyMinimalLock, reparsed.patch),
    [],
    'Exporting and re-importing a styleLock with undefined optional fields must produce 0 diffs'
  );

  // Chỉ khác khoảng trắng đầu/cuối -> 0 diffs
  const whitespaceOnly = parseStyleLockImportJson(
    JSON.stringify({
      styleNameVi: '  Tối giản chuẩn kênh  ',
      visualStyleEn: '  Clean realistic studio look  '
    })
  );
  assert.deepEqual(diffStyleLockImport(legacyMinimalLock, whitespaceOnly.patch), []);

  // Thay đổi thực sự 2 trường -> trả đúng 2 dòng Diff chính xác
  const partialUpdate = parseStyleLockImportJson(
    JSON.stringify({
      enabled: true,
      cameraLensEn: '50mm f/1.8 prime lens'
    })
  );
  const diffs = diffStyleLockImport(legacyMinimalLock, partialUpdate.patch);
  assert.equal(diffs.length, 2);
  assert.equal(diffs[0].field, 'enabled');
  assert.equal(diffs[0].before, 'Đang tắt (false)');
  assert.equal(diffs[0].after, 'Đang bật (true)');
  assert.equal(diffs[1].field, 'cameraLensEn');
  assert.equal(diffs[1].before, '(Trống)');
  assert.equal(diffs[1].after, '50mm f/1.8 prime lens');
});
