import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChannelCharacter, ChannelLocation } from '../types/domain';
import {
  applyEnrichOnlyResponse,
  buildStep4ScriptResult,
  formatCharacterOutfitSummaryVi,
  parseRawScreenplay,
  planScreenplaySyncBatch,
  reconcileCharacterCodeChange,
  reconcileLocationCodeChange,
  resetAllCharactersToNew
} from './rawScreenplayConverter';
import { parseAndValidateImportedAgentJson } from './agentJsonImportHelper';
import { buildChannelVoiceCast, extractDialogueLinesFromOutputs } from './phonicDialogueStudio';
import { synthesizeVoiceoverCleanFromDraft } from './scriptManualEditor';
import {
  buildCharacterBodyTurnaroundPromptEn,
  buildCharacterPortraitPromptEn,
  resolveConcreteLocationSpec
} from './characterContinuity';
import { buildEmptyLocationPlatePromptEn } from './sceneConsistencyEngine';
import { buildSafeLocationPromptEn } from './offlineWave1Generators';

const SAMPLE_SCRIPT = `TIÊU ĐỀ: Con dâu lên cơn đau đẻ, mẹ chồng mê tín bắt nhịn qua giao thừa vì sợ đẻ giờ xấu xung khắc cả nhà

BỐI CẢNH CHUNG:
- Địa điểm: Phòng khách nhà cấp 4 nông thôn
- Không gian: Tường sơn trắng ngà ám xám xanh, nền gạch men vân sáng. Giữa phòng có bàn trà gỗ mặt kính và bộ ghế gỗ có nệm màu be. Tivi màn phẳng treo tường đối diện đang chiếu chương trình đón giao thừa. Cửa chính ở bên phải phòng.
- Thời gian: Đêm giao thừa, hơn 23 giờ
- Ánh sáng: Đèn LED trắng ấm trên trần, ánh tivi nhấp nháy, ngoài cửa chính tối
- Không khí: Ngột ngạt, căng thẳng, trong khi cả xóm đang chờ đón Tết

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, người Việt Nam, da trắng hồng nhợt nhạt vì đau, mặc váy bầu dáng suông dài qua gối màu xanh dương nhạt, phụ kiện: khuyên tai tròn nhỏ, tính cách: chính diện, hiền, nhẫn nhịn, thương con, giọng miền Bắc
- Bà Tuyết (Mẹ chồng): nữ, 58 tuổi, người Việt Nam, mặt sắc nghiêm nghị, mặc áo dài tay vải cotton màu nâu nhạt, quần vải đen ống rộng, phụ kiện: vòng ngọc ở cổ tay, tính cách: phản diện mê tín, gia trưởng, giọng miền Bắc
- Dũng: nam, 30 tuổi, người Việt Nam, dáng người cao rắn chắc, mặc áo áo phông cotton cộc tay màu xám xanh cotton gân màu xám xanh và quần đùi kaki màu cát, phụ kiện: đồng hồ đeo tay, tính cách: chính diện, hiền nhưng quyết đoán, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM GIAO THỪA
(Tiếng pháo hoa vọng lại từ xa)
HẠNH: Mẹ ơi, con đau lắm rồi, vỡ ối thật rồi!
BÀ TUYẾT: BÀ TUYẾT: Cố nhịn thêm nửa tiếng qua giao thừa đã, thầy bảo sinh giờ này xung khắc cả nhà!

CẢNH 2 - PHÒNG KHÁCH - ĐÊM GIAO THỪA
(Dũng chạy xe về vội trong áo ba lỗ dính mồ hôi)
DŨNG: DŨNG: Mẹ tránh ra để con đưa vợ con đi bệnh viện ngay bây giờ!
MẸ CHỒNG: Mày dám cãi lời tao à?

CẢNH 4 - NÓI VỚI KHÁN GIẢ
(Nhìn thẳng ống kính chân thành)
DŨNG: Nếu ở vào hoàn cảnh đó, bạn có dám đứng lên bảo vệ vợ con mình không?`;

function makeExistingChar(overrides: Partial<ChannelCharacter>): ChannelCharacter {
  return {
    id: overrides.id || 'char_existing_1',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: overrides.code || 'CHAR_02',
    name: overrides.name || 'Hạnh',
    roleVi: overrides.roleVi || 'Nhân vật cũ',
    visualDnaVi: overrides.visualDnaVi || 'DNA cũ',
    visualDnaEn: overrides.visualDnaEn || 'Existing English DNA',
    defaultOutfitEn: overrides.defaultOutfitEn || 'Light blue maternity dress',
    portraitSheetDriveUrl: 'https://drive.google.com/portrait-keep-me',
    referenceSheetDriveUrl: 'https://drive.google.com/turnaround-keep-me',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

function makeExistingLoc(overrides: Partial<ChannelLocation>): ChannelLocation {
  return {
    id: overrides.id || 'loc_existing_1',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: overrides.code || 'LOC_03',
    nameVi: overrides.nameVi || 'Phòng khách nhà cấp 4 nông thôn',
    settingDnaVi: overrides.settingDnaVi || 'Bối cảnh cũ',
    settingDnaEn: overrides.settingDnaEn || 'Old rural living room',
    referencePlateDriveUrl: 'https://drive.google.com/plate-keep-me',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

test('parses sample Vietnamese screenplay with auto-fixes, accents, aliases, CTA, and outfit drift warnings', () => {
  const parsed = parseRawScreenplay({
    rawText: SAMPLE_SCRIPT,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_1',
    draftScriptOutputId: 'out_fixed_sample'
  });

  assert.equal(parsed.draftScriptOutputId, 'out_fixed_sample');
  assert.equal(parsed.characters.length, 3);
  assert.equal(parsed.characters[0].name, 'Hạnh');
  assert.equal(parsed.characters[0].voiceAccentVi, 'Giọng miền Bắc');
  assert.equal(parsed.characters[0].voiceAccentEn, 'Northern Vietnamese accent');

  // Alias matching: "Bà Tuyết (Mẹ chồng)" khớp "MẸ CHỒNG:"
  const baTuyet = parsed.characters.find((c) => c.name === 'Bà Tuyết');
  assert.ok(baTuyet);
  assert.ok(baTuyet.aliases.some((a) => a.toLowerCase().includes('mẹ chồng')));
  const motherInLawLine = parsed.dialogueLines.find((l) => l.line_vi.includes('Mày dám cãi lời tao'));
  assert.ok(motherInLawLine);
  assert.equal(motherInLawLine.speaker_code, baTuyet.code);

  // Auto-clean doubled word & repeated phrase on Dũng
  const dung = parsed.characters.find((c) => c.name === 'Dũng');
  assert.ok(dung);
  assert.ok(!dung.visualDnaVi.includes('áo áo phông'));
  assert.ok(parsed.autoFixes.some((f) => f.kind === 'duplicate_word'));

  // Auto-clean doubled speaker prefixes
  const dupSpeakerFixes = parsed.autoFixes.filter((f) => f.kind === 'duplicate_speaker_prefix');
  assert.equal(dupSpeakerFixes.length, 2);

  // Renumbered scene gap: CẢNH 4 -> 3
  assert.equal(parsed.scenes.length, 3);
  assert.equal(parsed.scenes[2].originalSceneNo, 4);
  assert.equal(parsed.scenes[2].sceneNo, 3);
  assert.equal(parsed.scenes[2].isDirectToCamera, true);
  assert.ok(parsed.ctaText.includes('bảo vệ vợ con'));
  assert.ok(parsed.warnings.some((w) => w.kind === 'scene_gap'));

  // Outfit drift warning: Dũng mặc áo ba lỗ vs áo phông
  assert.ok(
    parsed.warnings.some((w) => w.kind === 'outfit_drift' && w.messageVi.includes('áo ba lỗ'))
  );
});

test('allocates collision-free codes from maxIndex + 1 and live re-syncs dialogue speaker_code and scene locationCode', () => {
  const existingChars = [makeExistingChar({ id: 'c_old', code: 'CHAR_05', name: 'Hạnh' })];
  const existingLocs = [
    makeExistingLoc({ id: 'l_old', code: 'LOC_04', nameVi: 'Phòng khách nhà cấp 4 nông thôn' })
  ];

  const parsed = parseRawScreenplay({
    rawText: SAMPLE_SCRIPT,
    existingCharacters: existingChars,
    existingLocations: existingLocs,
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_2'
  });

  const hanh = parsed.characters.find((c) => c.name === 'Hạnh')!;
  const tuyet = parsed.characters.find((c) => c.name === 'Bà Tuyết')!;
  const dung = parsed.characters.find((c) => c.name === 'Dũng')!;
  assert.equal(hanh.code, 'CHAR_05');
  assert.equal(hanh.matchedCharacterId, 'c_old');
  assert.equal(tuyet.code, 'CHAR_06');
  assert.equal(dung.code, 'CHAR_07');

  // Re-sync character code change propagates to all dialogueLines
  const resyncedChar = reconcileCharacterCodeChange(parsed, dung.draftKey, { code: 'CHAR_12' });
  const dungLines = resyncedChar.dialogueLines.filter((l) => l.speaker_name === 'Dũng');
  assert.ok(dungLines.length >= 2);
  assert.ok(dungLines.every((l) => l.speaker_code === 'CHAR_12'));

  // Re-sync location code change propagates to all scenes
  const mainLoc = resyncedChar.locations[0];
  assert.equal(mainLoc.code, 'LOC_04');
  const resyncedLoc = reconcileLocationCodeChange(resyncedChar, mainLoc.draftKey, {
    code: 'LOC_09'
  });
  assert.ok(resyncedLoc.scenes.every((s) => s.locationCode === 'LOC_09'));
});

test('deduplicates repeated sub-locations across multiple scenes using normalized Vietnamese key', () => {
  const scriptWithSubLocs = `TIÊU ĐỀ: Thử gom bối cảnh con

BỐI CẢNH CHUNG:
- Địa điểm: Nhà riêng ở quê

CẢNH 1 - PHÒNG KHÁCH - BUỔI SÁNG
HẠNH: Chào buổi sáng.

CẢNH 2 - Gian Bếp - BUỔI TRƯA
HẠNH: Cơm xong rồi.

CẢNH 3 - Phòng   khách - BUỔI TỐI
HẠNH: Về nghỉ thôi.`;

  const parsed = parseRawScreenplay({
    rawText: scriptWithSubLocs,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_3'
  });

  // Phòng khách (Cảnh 1 và Cảnh 3) phải gom về chung 1 LOC_XX!
  const livingRooms = parsed.locations.filter((l) => l.normalizedKey === 'phong khach');
  assert.equal(livingRooms.length, 1);
  assert.deepEqual(livingRooms[0].sceneNumbers, [1, 3]);
  assert.equal(parsed.scenes[0].locationCode, parsed.scenes[2].locationCode);
  assert.notEqual(parsed.scenes[0].locationCode, parsed.scenes[1].locationCode);
});

test('preserves silent action beats/scenes and keeps Step 4 schema validation + Phonic TTS skipping SILENT cleanly', () => {
  const silentScript = `TIÊU ĐỀ: Cảnh hành động câm

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, mặc váy xanh, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
(Gió thổi mạnh làm cánh cửa bật mở)
Hạnh run rẩy lùi lại phía sau, tay ôm chặt chiếc hộp gỗ.

CẢNH 2 - PHÒNG KHÁCH - ĐÊM
HẠNH: Ai ngoài đó?`;

  const parsed = parseRawScreenplay({
    rawText: silentScript,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_silent'
  });

  const silentLines = parsed.dialogueLines.filter((d) => d.speaker_code === 'SILENT');
  assert.ok(silentLines.length >= 1);
  assert.ok(silentLines.every((d) => d.line_vi === '' && d.stage_direction.length > 0));

  const step4Result = buildStep4ScriptResult(parsed);
  const validation = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(step4Result),
    agentId: 'script',
    itemId: 'item_silent',
    channelCharacters: [],
    channelLocations: []
  });

  assert.equal(validation.ok, true, `Expected valid Step 4 JSON, got: ${JSON.stringify(validation.errors)}`);
  assert.ok(!validation.warnings.some((w) => w.messageVi.includes('SILENT')));

  // Phonic TTS skips SILENT completely
  const cast = buildChannelVoiceCast([
    makeExistingChar({ code: 'CHAR_01', name: 'Hạnh', voiceAccentVi: 'Giọng miền Bắc' })
  ]);
  const tts = extractDialogueLinesFromOutputs({
    scriptOutput: { result: step4Result },
    cast
  });
  assert.equal(tts.lines.length, 1);
  assert.equal(tts.lines[0].text, 'Ai ngoài đó?');
  assert.ok(!tts.lines.some((l) => !l.text.trim()));

  // voiceover_clean also excludes SILENT
  const vo = synthesizeVoiceoverCleanFromDraft({
    key_message: 'Test',
    content_genre: 'short_film_drama',
    script_mode: 'dialogue_screenplay',
    story_beats: [],
    evidence: [],
    hooks: [],
    script: { hook: '', problem: '', main: '', climax: '', cta: '' },
    dialogue_lines: (step4Result.platform.dialogue_lines as Array<Record<string, unknown>>).map((r) => ({
      scene_no: Number(r.scene_no),
      speaker_code: String(r.speaker_code),
      speaker_name: String(r.speaker_name),
      emotion_tone: String(r.emotion_tone || ''),
      stage_direction: String(r.stage_direction || ''),
      line_vi: String(r.line_vi || '')
    })),
    voiceover_clean: '',
    on_screen_captions: [],
    format_id: 'short_vertical'
  });
  assert.equal(vo, 'Ai ngoài đó?');
});

test('applyEnrichOnlyResponse updates only *En, hooks, storyBeats, captions, and emotionToneByIndex without mutating line_vi/codes/count', () => {
  const parsed = parseRawScreenplay({
    rawText: SAMPLE_SCRIPT,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_enrich'
  });

  const beforeLines = parsed.dialogueLines.map((l) => ({
    scene_no: l.scene_no,
    speaker_code: l.speaker_code,
    line_vi: l.line_vi
  }));

  const enriched = applyEnrichOnlyResponse(parsed, {
    characterEnrichments: [
      {
        code: 'CHAR_01',
        visualDnaEn: '27-year-old Vietnamese woman, pale fair skin',
        defaultOutfitEn: 'Light blue loose maternity dress',
        signaturePropsEn: 'Small gold hoop earrings'
      }
    ],
    locationEnrichments: [
      {
        code: 'LOC_01',
        settingDnaEn: 'Modest rural Vietnamese living room',
        lightingTimeEn: 'Warm overhead LED at late night',
        keyPropsEn: 'Glass coffee table, wooden sofa',
        colorPaletteEn: 'Warm amber and muted teal'
      }
    ],
    hooks: ['Đêm giao thừa vỡ ối nhưng mẹ chồng bắt nhịn...'],
    storyBeats: ['Mở đầu căng thẳng', 'Xung đột bùng nổ', 'CTA khán giả'],
    onScreenCaptions: ['Vỡ ối đêm giao thừa!'],
    emotionToneByIndex: {
      '0': 'Hoảng hốt, đau đớn',
      '1': 'Gay gắt, mê tín'
    },
    modelUsed: 'gemini-2.5-flash'
  });

  assert.equal(enriched.dialogueLines.length, beforeLines.length);
  enriched.dialogueLines.forEach((ln, i) => {
    assert.equal(ln.scene_no, beforeLines[i].scene_no);
    assert.equal(ln.speaker_code, beforeLines[i].speaker_code);
    assert.equal(ln.line_vi, beforeLines[i].line_vi);
  });
  assert.equal(enriched.dialogueLines[0].emotion_tone, 'Hoảng hốt, đau đớn');
  assert.equal(enriched.dialogueLines[1].emotion_tone, 'Gay gắt, mê tín');
  assert.equal(enriched.characters[0].visualDnaEn, '27-year-old Vietnamese woman, pale fair skin');
  assert.equal(enriched.locations[0].settingDnaEn, 'Modest rural Vietnamese living room');
  assert.equal(enriched.enrichedByAi, true);
});

test('planScreenplaySyncBatch separates set vs update, skips empty update ops, preserves images/codes, and stays idempotent on retry', () => {
  const existingHanh = makeExistingChar({ id: 'c_hanh', code: 'CHAR_02', name: 'Hạnh' });
  const existingLoc = makeExistingLoc({
    id: 'l_living',
    code: 'LOC_01',
    nameVi: 'Phòng khách nhà cấp 4 nông thôn'
  });

  let parsed = parseRawScreenplay({
    rawText: SAMPLE_SCRIPT,
    existingCharacters: [existingHanh],
    existingLocations: [existingLoc],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_batch',
    draftScriptOutputId: 'out_idempotent_123'
  });

  // Case 1: Hạnh & Phòng khách đã khớp NHƯNG không tích trường nào -> BỎ QUA HOÀN TOÀN batch.update!
  const planNoOverwrite = planScreenplaySyncBatch({
    parsed,
    ownerId: 'uid_1',
    channelId: 'ch_1',
    itemId: 'item_batch',
    platformId: 'tiktok',
    nextVersion: 2
  });

  assert.equal(planNoOverwrite.summary.updatedCharactersCount, 0);
  assert.equal(planNoOverwrite.summary.skippedCharactersCount, 1);
  assert.equal(planNoOverwrite.summary.updatedLocationsCount, 0);
  assert.equal(planNoOverwrite.summary.skippedLocationsCount, 1);
  assert.equal(
    planNoOverwrite.ops.filter((op) => op.op === 'update').length,
    0,
    'Must skip batch.update when zero fields are checked'
  );
  assert.equal(planNoOverwrite.summary.newCharactersCount, 2); // Bà Tuyết + Dũng

  // Case 2: Tích chọn cập nhật CHỈ voiceAccentVi cho Hạnh -> update patch chỉ có voiceAccentVi + updatedAt
  const hanhDraft = parsed.characters.find((c) => c.matchedCharacterId === 'c_hanh')!;
  parsed = reconcileCharacterCodeChange(parsed, hanhDraft.draftKey, {
    updateFields: ['voiceAccentVi']
  });

  const planRetry1 = planScreenplaySyncBatch({
    parsed,
    ownerId: 'uid_1',
    channelId: 'ch_1',
    itemId: 'item_batch',
    platformId: 'tiktok',
    nextVersion: 2
  });
  const planRetry2 = planScreenplaySyncBatch({
    parsed,
    ownerId: 'uid_1',
    channelId: 'ch_1',
    itemId: 'item_batch',
    platformId: 'tiktok',
    nextVersion: 2
  });

  const hanhUpdateOp = planRetry1.ops.find(
    (op) => op.op === 'update' && op.collection === 'characters' && op.docId === 'c_hanh'
  );
  assert.ok(hanhUpdateOp);
  assert.deepEqual(Object.keys(hanhUpdateOp.data).sort(), ['updatedAt', 'voiceAccentVi']);

  // Idempotent retry: same IDs for Step 4 output and new characters
  const outOp1 = planRetry1.ops.find((op) => op.collection === 'outputs')!;
  const outOp2 = planRetry2.ops.find((op) => op.collection === 'outputs')!;
  assert.equal(outOp1.docId, 'out_idempotent_123');
  assert.equal(outOp2.docId, 'out_idempotent_123');
  assert.deepEqual(
    planRetry1.newCharacters.map((c) => c.id),
    planRetry2.newCharacters.map((c) => c.id)
  );
});

test('preserves valid Vietnamese pronouns and reduplicatives in line_vi while still cleaning description typos', () => {
  const script = `TIÊU ĐỀ: Thử bảo toàn đại từ lặp trong lời thoại

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, mặc váy bầu màu xanh, giọng miền Bắc
- Dũng: nam, 30 tuổi, mặc áo áo phông màu xám xanh, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
DŨNG: Lỡ mẹ con con có chuyện thì sao?
HẠNH: Vợ con con mà có chuyện gì thì anh ân hận cả đời!
DŨNG: Đợi đợi anh lấy xe ngay đây.`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_pronoun'
  });

  // Lời thoại hợp lệ phải giữ nguyên "con con"
  assert.equal(parsed.dialogueLines[0].line_vi, 'Lỡ mẹ con con có chuyện thì sao?');
  assert.equal(parsed.dialogueLines[1].line_vi, 'Vợ con con mà có chuyện gì thì anh ân hận cả đời!');

  // Mô tả nhân vật vẫn tự sửa "áo áo phông"
  const dung = parsed.characters.find((c) => c.name === 'Dũng')!;
  assert.ok(!dung.visualDnaVi.includes('áo áo phông'));

  // Lỗi gõ lặp rõ ràng ngoài whitelist trong thoại vẫn được tự sửa
  assert.equal(parsed.dialogueLines[2].line_vi, 'Đợi anh lấy xe ngay đây.');
});

test('merges consecutive mid-sentence dialogue lines ending with comma both with and without repeated speaker prefix', () => {
  const script = `TIÊU ĐỀ: Thử gộp câu xuống dòng giữa chừng

NHÂN VẬT:
- Bà Tuyết: nữ, 58 tuổi, mặc áo nâu, giọng miền Bắc
- Hạnh: nữ, 27 tuổi, mặc váy xanh, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
BÀ TUYẾT: Nam mô A Di Đà Phật, con xin các cụ rủ lòng thương,
BÀ TUYẾT: cho cháu sinh thuận giờ, thuận mệnh.
HẠNH: Mẹ ơi, con đau bụng quá,
không thể nhịn thêm được nữa rồi!`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_merge'
  });

  assert.equal(parsed.dialogueLines.length, 2);
  assert.equal(
    parsed.dialogueLines[0].line_vi,
    'Nam mô A Di Đà Phật, con xin các cụ rủ lòng thương, cho cháu sinh thuận giờ, thuận mệnh.'
  );
  assert.equal(
    parsed.dialogueLines[1].line_vi,
    'Mẹ ơi, con đau bụng quá, không thể nhịn thêm được nữa rồi!'
  );
  assert.equal(parsed.dialogueLines.filter((l) => l.isSilent).length, 0);
  assert.equal(
    parsed.autoFixes.filter((f) => f.kind === 'merge_broken_line').length,
    2
  );
});

test('splits platform.script (hook/problem/main/climax) on speaker-turn or scene boundaries without cutting mid-turn', () => {
  const script = `TIÊU ĐỀ: Thử cắt ranh giới theo lượt thoại

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, mặc váy xanh, giọng miền Bắc
- Bà Tuyết: nữ, 58 tuổi, mặc áo nâu, giọng miền Bắc
- Dũng: nam, 30 tuổi, mặc áo phông xám, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
HẠNH: Mở đầu thật căng thẳng!
BÀ TUYẾT: Mày im ngay đi!
BÀ TUYẾT: Cả nhà này phải nghe tao!

CẢNH 2 - PHÒNG KHÁCH - ĐÊM
DŨNG: Mẹ thôi ngay đi!
DŨNG: Con đưa vợ đi viện đây!
HẠNH: Anh ơi nhanh lên!

CẢNH 3 - PHÒNG KHÁCH - ĐÊM
BÀ TUYẾT: Mày dám trái lời tao à?
DŨNG: Con chọn vợ con con chứ không chọn mê tín!`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_turns'
  });

  const step4 = buildStep4ScriptResult(parsed);
  const s = step4.platform.script as {
    hook: string;
    problem: string;
    main: string;
    climax: string;
  };

  // 2 câu liên tiếp của Bà Tuyết ở Cảnh 1 phải nằm trọn trong cùng 1 phần
  const inSameSection = (a: string, b: string) =>
    [s.hook, s.problem, s.main, s.climax].some(
      (section) => section.includes(a) && section.includes(b)
    );

  assert.equal(
    inSameSection('Mày im ngay đi!', 'Cả nhà này phải nghe tao!'),
    true,
    '2 câu liên tiếp của Bà Tuyết ở Cảnh 1 không được bị cắt đôi'
  );
  assert.equal(
    inSameSection('Mẹ thôi ngay đi!', 'Con đưa vợ đi viện đây!'),
    true,
    '2 câu liên tiếp của Dũng ở Cảnh 2 không được bị cắt đôi'
  );
  assert.ok(s.climax.includes('Con chọn vợ con con chứ không chọn mê tín!'));
});

test('blocks cross-honorific and >15yr age-gap character auto-matching (Hạnh 27t must not match Bà Hạnh 60t)', () => {
  const existingChars = [
    {
      id: 'char_ba_hanh',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_06',
      name: 'Bà Hạnh',
      roleVi: 'Mẹ chồng, 60 tuổi',
      visualDnaVi: 'Phụ nữ Việt Nam 60 tuổi, tóc búi thấp pha bạc',
      visualDnaEn: '60-year-old Vietnamese woman',
      defaultOutfitEn: 'dark silk blouse',
      isLocked: false,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
      schemaVersion: 1
    },
    {
      id: 'char_ba_tuyet',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_12',
      name: 'Bà Tuyết (Mẹ chồng)',
      roleVi: 'nữ, 58 tuổi',
      visualDnaVi: 'Phụ nữ 58 tuổi',
      visualDnaEn: '58-year-old Vietnamese woman',
      defaultOutfitEn: 'brown ao ba ba',
      isLocked: false,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
      schemaVersion: 1
    }
  ];

  const script = `TIÊU ĐỀ: Chặn ghép nhầm thế hệ

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, mang thai, mặc váy bầu xanh, giọng miền Bắc
- Bà Tuyết: nữ, 58 tuổi, mặc áo bà ba nâu, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
HẠNH: Mẹ ơi con đau bụng!
BÀ TUYẾT: Ngồi yên đó đi!`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: existingChars,
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_age_guard'
  });

  const hanhDraft = parsed.characters.find((c) => c.name === 'Hạnh');
  const baTuyetDraft = parsed.characters.find((c) => c.name === 'Bà Tuyết');
  assert.ok(hanhDraft);
  assert.equal(hanhDraft.matchedCharacterId, null, 'Hạnh 27t MUST NOT auto-match into Bà Hạnh 60t');
  assert.notEqual(hanhDraft.code, 'CHAR_06');

  assert.ok(baTuyetDraft);
  assert.equal(baTuyetDraft.matchedCharacterId, 'char_ba_tuyet', 'Bà Tuyết 58t should still match Bà Tuyết (Mẹ chồng) 58t');
  assert.equal(baTuyetDraft.code, 'CHAR_12');
});

test('blocks >12yr age gap and cross-gender auto-match, synthesizes accurate offline EN DNA (woman/man/pregnant/outfit), and remaps preview lines preserving SILENT', () => {
  const existingChars = [
    {
      id: 'char_lan_old',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_02',
      name: 'Lan',
      roleVi: 'nữ, 42 tuổi',
      visualDnaVi: 'Phụ nữ 42 tuổi',
      visualDnaEn: '42-year-old Vietnamese woman',
      defaultOutfitEn: 'dark blouse',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
      schemaVersion: 1
    },
    {
      id: 'char_minh_male',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_03',
      name: 'Minh',
      roleVi: 'nam, 28 tuổi',
      visualDnaVi: 'Nam 28 tuổi',
      visualDnaEn: '28-year-old Vietnamese man',
      defaultOutfitEn: 'white shirt',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
      schemaVersion: 1
    },
    {
      id: 'char_ba_hanh',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_06',
      name: 'Bà Hạnh',
      roleVi: 'Mẹ chồng, 60 tuổi',
      visualDnaVi: 'Phụ nữ 60 tuổi',
      visualDnaEn: '60-year-old Vietnamese woman',
      defaultOutfitEn: 'brown blouse',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
      schemaVersion: 1
    }
  ];

  const script = `TIÊU ĐỀ: Kiểm thử tạo mới DNA tiếng Anh offline & ánh xạ

NHÂN VẬT:
- Lan: nữ, 27 tuổi, mặt hiền dịu, mặc váy bầu dáng suông màu xanh dương nhạt, giọng miền Bắc
- Minh: nữ, 28 tuổi, dáng thanh mảnh, mặc áo sơ mi trắng, giọng miền Bắc
- Bà Tuyết (Mẹ chồng): nữ, 58 tuổi, gương mặt sắc nghiêm nghị, mặc áo dài tay vải cotton màu nâu nhạt, quần vải đen ống rộng, phụ kiện: vòng ngọc ở cổ tay, giọng miền Bắc
- Hạnh: nữ, 27 tuổi, đang mang bầu, mặc váy bầu dáng suông qua gối màu xanh dương nhạt, phụ kiện: khuyên tai tròn nhỏ, giọng miền Bắc
- Dũng: nam, 30 tuổi, dáng cao rắn chắc, mặc áo phông cotton cộc tay màu xám xanh và quần đùi kaki màu cát, phụ kiện: đồng hồ đeo tay, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
HẠNH: Mẹ ơi con đau bụng quá!
BÀ TUYẾT: Cố nhịn thêm chút nữa đi!
DŨNG: Mẹ tránh ra cho con đưa vợ đi viện!

CẢNH 2 - HIÊN NHÀ - ĐÊM
(Bà Tuyết đứng lặng bên cửa, ánh mắt chùng xuống dưới ánh đèn vàng.)`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: existingChars,
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_offline_dna'
  });

  // Lệch tuổi 42 - 27 = 15 > 12 -> không match Lan cũ
  const lanDraft = parsed.characters.find((c) => c.name === 'Lan')!;
  assert.equal(lanDraft.matchedCharacterId, null);
  assert.equal(lanDraft.detectedGender, 'female');
  assert.equal(lanDraft.detectedAge, 27);

  // Khác giới tính (nữ vs nam) -> không match Minh cũ
  const minhDraft = parsed.characters.find((c) => c.name === 'Minh')!;
  assert.equal(minhDraft.matchedCharacterId, null);
  assert.match(minhDraft.visualDnaEn, /28-year-old Vietnamese woman/i);

  // Bà Tuyết 58t -> woman (KHÔNG được rơi về man)
  const tuyetDraft = parsed.characters.find((c) => c.name === 'Bà Tuyết')!;
  assert.equal(tuyetDraft.matchedCharacterId, null);
  assert.match(tuyetDraft.visualDnaEn, /58-year-old Vietnamese woman/i);
  assert.doesNotMatch(tuyetDraft.visualDnaEn, /\bman\b/i);
  assert.match(tuyetDraft.defaultOutfitEn, /light brown long-sleeve cotton blouse/i);
  assert.match(tuyetDraft.signaturePropsEn, /jade bracelet/i);

  // Hạnh 27t bầu -> KHÔNG match Bà Hạnh CHAR_06, đúng DNA woman + visibly pregnant + maternity dress
  const hanhDraft = parsed.characters.find((c) => c.name === 'Hạnh')!;
  assert.equal(hanhDraft.matchedCharacterId, null);
  assert.notEqual(hanhDraft.code, 'CHAR_06');
  assert.match(hanhDraft.visualDnaEn, /27-year-old Vietnamese woman/i);
  assert.match(hanhDraft.visualDnaEn, /visibly pregnant/i);
  assert.match(hanhDraft.defaultOutfitEn, /maternity dress/i);
  assert.match(hanhDraft.signaturePropsEn, /small hoop earrings/i);

  // Dũng 30t nam -> đúng man + t-shirt + shorts + wristwatch
  const dungDraft = parsed.characters.find((c) => c.name === 'Dũng')!;
  assert.equal(dungDraft.matchedCharacterId, null);
  assert.match(dungDraft.visualDnaEn, /30-year-old Vietnamese man/i);
  assert.match(dungDraft.defaultOutfitEn, /t-shirt/i);
  assert.match(dungDraft.defaultOutfitEn, /shorts/i);
  assert.match(dungDraft.signaturePropsEn, /wristwatch/i);

  // Đổi ánh xạ thủ công trên Preview: Hạnh -> ghép vào CHAR_06 (Bà Hạnh) -> cập nhật speaker_code & speaker_name, giữ nguyên SILENT
  const silentBefore = parsed.dialogueLines.filter((l) => l.isSilent).length;
  assert.ok(silentBefore >= 1);
  const remapped = reconcileCharacterCodeChange(parsed, hanhDraft.draftKey, {
    code: 'CHAR_06',
    speakerName: 'Bà Hạnh',
    matchedCharacterId: 'char_ba_hanh',
    matchReasonVi: 'Ghép tay với "Bà Hạnh" (CHAR_06)'
  });
  const hanhLine = remapped.dialogueLines.find((l) => l.line_vi.includes('đau bụng'))!;
  assert.equal(hanhLine.speaker_code, 'CHAR_06');
  assert.equal(hanhLine.speaker_name, 'Bà Hạnh');
  assert.equal(remapped.dialogueLines.filter((l) => l.isSilent).length, silentBefore);
  assert.ok(remapped.dialogueLines.some((l) => l.speaker_code === 'SILENT'));
});

test('blocks auto-match on signature outfit/context conflicts (Hạnh 27t pregnant vs CHAR_09 Hạnh 30t mourning headband), avoids "áo dài tay" false conflict, and supports resetAllCharactersToNew', () => {
  const existingChars: ChannelCharacter[] = [
    {
      id: 'char_hanh_mourning',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_09',
      name: 'Hạnh',
      roleVi: 'nữ, 30 tuổi — Con gái út chịu tang',
      visualDnaVi: 'Phụ nữ 30 tuổi, mặc đồ tang đen, đeo khăn tang trắng trên trán',
      visualDnaEn: '30-year-old Vietnamese woman wearing black mourning clothes and white mourning headband',
      defaultOutfitEn: 'black mourning ao dai',
      signaturePropsEn: 'white mourning headband',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    },
    {
      id: 'char_tuyet_same',
      ownerId: 'uid_1',
      channelId: 'ch_1',
      code: 'CHAR_12',
      name: 'Bà Tuyết',
      roleVi: 'nữ, 58 tuổi — Mẹ chồng',
      visualDnaVi: 'Phụ nữ 58 tuổi, mặc áo dài tay vải cotton màu nâu nhạt, quần vải đen ống rộng',
      visualDnaEn: '58-year-old Vietnamese woman',
      defaultOutfitEn: 'light brown long-sleeve cotton blouse, black wide-leg fabric trousers',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    }
  ];

  const script = `TIÊU ĐỀ: Chặn ghép nhầm Hạnh bầu vào Hạnh khăn tang

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, đang mang bầu, mặc váy bầu dáng suông màu xanh dương nhạt, giọng miền Bắc
- Bà Tuyết: nữ, 58 tuổi, mặc áo dài tay vải cotton màu nâu nhạt, quần vải đen ống rộng, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM
HẠNH: Mẹ ơi con đau bụng quá!
BÀ TUYẾT: Ngồi xuống đây mẹ xem nào!

CẢNH 2 - HIÊN NHÀ - ĐÊM
(Bà Tuyết đứng lặng bên cửa.)`;

  const parsed = parseRawScreenplay({
    rawText: script,
    existingCharacters: existingChars,
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_conflict_guard'
  });

  // Hạnh 27t mang bầu KHÔNG được auto-match vào CHAR_09 (Hạnh 30t mặc đồ tang + khăn tang trắng)
  const hanhDraft = parsed.characters.find((c) => c.name === 'Hạnh')!;
  assert.equal(hanhDraft.matchedCharacterId, null);
  assert.notEqual(hanhDraft.code, 'CHAR_09');

  // Bà Tuyết mặc "áo dài tay vải cotton" KHÔNG bị nhận nhầm là "áo dài" truyền thống -> vẫn auto-match vào CHAR_12
  const tuyetDraft = parsed.characters.find((c) => c.name === 'Bà Tuyết')!;
  assert.equal(tuyetDraft.matchedCharacterId, 'char_tuyet_same');
  assert.equal(tuyetDraft.code, 'CHAR_12');

  // Tóm tắt outfit cho dropdown hiển thị rõ đồ tang/khăn tang để người dùng nhận ra ngay
  assert.match(formatCharacterOutfitSummaryVi(existingChars[0]), /khăn tang|đồ tang/i);

  // Bấm "Tạo mới tất cả cho tập này": mọi nhân vật đều tách mã mới (không đụng CHAR_09, CHAR_12) & giữ nguyên SILENT
  const silentBefore = parsed.dialogueLines.filter((l) => l.isSilent).length;
  assert.ok(silentBefore >= 1);
  const allNew = resetAllCharactersToNew(parsed, existingChars);
  for (const ch of allNew.characters) {
    assert.equal(ch.matchedCharacterId, null);
    assert.ok(ch.code !== 'CHAR_09' && ch.code !== 'CHAR_12');
    assert.deepEqual(ch.updateFields, []);
  }
  const newTuyet = allNew.characters.find((c) => c.name === 'Bà Tuyết')!;
  const tuyetLine = allNew.dialogueLines.find((l) => l.line_vi.includes('mẹ xem nào'))!;
  assert.equal(tuyetLine.speaker_code, newTuyet.code);
  assert.equal(allNew.dialogueLines.filter((l) => l.isSilent).length, silentBefore);
});

test('Pha 1: parses Mai/Phong/Tuấn outfits, hair, footwear, removes wristwatch from Part A only, keeps Visible Collar & Upper Outfit, strips (Cảnh 5: ...) from LOC_04, and isolates LOC_05 daytime porch without repeating MASTER STYLE', () => {
  const existingChars: ChannelCharacter[] = [
    {
      id: 'char_old_14',
      channelId: 'ch_1',
      ownerId: 'uid_1',
      code: 'CHAR_14',
      name: 'Nhân vật tập cũ',
      roleVi: 'Nhân vật cũ',
      visualDnaVi: 'nam 45 tuổi',
      visualDnaEn: '45-year-old Vietnamese man',
      defaultOutfitEn: 'gray shirt',
      signaturePropsEn: '',
      negativeTraitsEn: '',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      voiceStyleVi: '',
      isLocked: false,
      createdAt: '',
      updatedAt: ''
    }
  ];
  const existingLocs: ChannelLocation[] = [
    {
      id: 'loc_old_03',
      channelId: 'ch_1',
      ownerId: 'uid_1',
      code: 'LOC_03',
      nameVi: 'Bối cảnh tập cũ',
      settingDnaVi: 'Phòng cũ',
      settingDnaEn: 'old room',
      lightingTimeEn: 'soft light',
      keyPropsEn: '',
      colorPaletteEn: '',
      negativeTraitsEn: '',
      isLocked: false,
      createdAt: '',
      updatedAt: ''
    }
  ];

  const PHA1_SCRIPT = `TIÊU ĐỀ: Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết

BỐI CẢNH CHUNG:
- Địa điểm: Phòng khách nhà cấp 4 nông thôn (Cảnh 5: Hiên trước cửa chính)
- Không gian: Bàn ăn đá trắng vân xám chân đồng giữa phòng, trên bàn có mâm cơm, tivi treo tường phía sau, tủ gỗ cạnh cửa chính.
- Thời gian: Trưa cuối tuần
- Ánh sáng: Ánh sáng ban ngày tự nhiên qua cửa sổ
- Không khí: Căng thẳng, gia trưởng

NHÂN VẬT:
- Mai: nữ, 28 tuổi, hiền lành nhưng gương mặt có nét khắc khổ, tóc buộc thấp, mặc áo kiểu hồng đất tay bồng cũ, quần vải xám, đi dép be, tính cách: cam chịu, giọng miền Bắc
- Phong: nam, 34 tuổi, dáng người đậm, mặc áo ba lỗ trắng và quần vải đen, phụ kiện: đồng hồ đeo tay, tính cách: gia trưởng, giọng miền Bắc
- Tuấn: nam, 30 tuổi, mặc áo thun xanh than, quần đùi cotton đen, đi dép đen, tính cách: thẳng tính, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - TRƯA:
(Cả nhà ngồi quanh bàn ăn đá trắng, mâm cơm đặt giữa bàn)
PHONG: (quát lớn) Ai cho cô ngồi chung mâm với đàn ông trong nhà?

CẢNH 5 - HIÊN TRƯỚC CỬA CHÍNH:
(Mai đứng ở hiên ngoài, cửa chính đã khép, cầm túi vải nhỏ bước xuống bậc thềm)
MAI: Từ hôm nay em không quay lại nữa.`;

  const parsed = parseRawScreenplay({
    rawText: PHA1_SCRIPT,
    existingCharacters: existingChars,
    existingLocations: existingLocs,
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_pha1_check'
  });

  // 1) Nhân vật: mã tiếp nối CHAR_15 (Mai), CHAR_16 (Phong), CHAR_17 (Tuấn)
  const mai = parsed.characters.find((c) => c.name === 'Mai')!;
  const phong = parsed.characters.find((c) => c.name === 'Phong')!;
  const tuan = parsed.characters.find((c) => c.name === 'Tuấn')!;
  assert.equal(mai.code, 'CHAR_15');
  assert.equal(phong.code, 'CHAR_16');
  assert.equal(tuan.code, 'CHAR_17');

  // Mai: đủ dusty-pink puff-sleeve blouse, low tied hair, beige sandals, không mâu thuẫn mặt
  assert.match(mai.defaultOutfitEn, /dusty-pink\s+puff-sleeve\s+blouse/i);
  assert.match(mai.upperOutfitEn || '', /dusty-pink\s+puff-sleeve\s+blouse/i);
  assert.match(mai.visualDnaEn, /low tied hair/i);
  assert.equal(mai.hairEn, 'low tied hair');
  assert.match(mai.defaultOutfitEn, /beige\s+sandals/i);
  assert.equal(mai.footwearEn, 'beige sandals');
  assert.match(mai.visualDnaEn, /gentle kind face/i);
  assert.match(mai.visualDnaEn, /weathered humble features/i);
  assert.doesNotMatch(mai.visualDnaEn, /stern sharp facial features/i);

  const maiPartA = buildCharacterPortraitPromptEn({
    code: mai.code,
    name: mai.name,
    visualDnaEn: mai.visualDnaEn,
    visualDnaVi: mai.visualDnaVi,
    defaultOutfitEn: mai.defaultOutfitEn,
    upperOutfitEn: mai.upperOutfitEn,
    signaturePropsEn: mai.signaturePropsEn,
    negativeTraitsEn: ''
  });
  assert.match(maiPartA, /Visible Collar & Upper Outfit:.*dusty-pink\s+puff-sleeve\s+blouse/i);

  // Phong: white sleeveless tank top; wristwatch KHÔNG ở Phần A nhưng VẪN ở Phần B
  assert.match(phong.defaultOutfitEn, /white\s+sleeveless\s+tank\s+top/i);
  assert.match(phong.signaturePropsEn, /wristwatch/i);
  const phongPartA = buildCharacterPortraitPromptEn({
    code: phong.code,
    name: phong.name,
    visualDnaEn: phong.visualDnaEn,
    visualDnaVi: phong.visualDnaVi,
    defaultOutfitEn: phong.defaultOutfitEn,
    upperOutfitEn: phong.upperOutfitEn,
    signaturePropsEn: phong.signaturePropsEn,
    negativeTraitsEn: ''
  });
  const phongPartB = buildCharacterBodyTurnaroundPromptEn({
    code: phong.code,
    name: phong.name,
    visualDnaEn: phong.visualDnaEn,
    visualDnaVi: phong.visualDnaVi,
    defaultOutfitEn: phong.defaultOutfitEn,
    signaturePropsEn: phong.signaturePropsEn,
    negativeTraitsEn: ''
  });
  assert.match(phongPartA, /Visible Collar & Upper Outfit:.*white\s+sleeveless\s+tank\s+top/i);
  assert.doesNotMatch(phongPartA, /Facial \/ Ear \/ Neck Accessories:.*wristwatch/i);
  assert.doesNotMatch(phongPartA, /wristwatch/i);
  assert.match(phongPartB, /Signature Props & Accessories:.*wristwatch/i);

  // Tuấn: navy-blue t-shirt, black cotton shorts, sandals
  assert.match(tuan.defaultOutfitEn, /navy-blue\s+t-shirt/i);
  assert.match(tuan.defaultOutfitEn, /black\s+cotton\s+shorts/i);
  assert.match(tuan.defaultOutfitEn, /sandals/i);
  const tuanPartA = buildCharacterPortraitPromptEn({
    code: tuan.code,
    name: tuan.name,
    visualDnaEn: tuan.visualDnaEn,
    visualDnaVi: tuan.visualDnaVi,
    defaultOutfitEn: tuan.defaultOutfitEn,
    upperOutfitEn: tuan.upperOutfitEn,
    signaturePropsEn: tuan.signaturePropsEn,
    negativeTraitsEn: ''
  });
  assert.match(tuanPartA, /Visible Collar & Upper Outfit:.*navy-blue\s+t-shirt/i);

  // 2) Bối cảnh: LOC_04 & LOC_05
  const loc04 = parsed.locations.find((l) => l.code === 'LOC_04')!;
  const loc05 = parsed.locations.find((l) => l.code === 'LOC_05')!;
  assert.ok(loc04, 'LOC_04 must exist');
  assert.ok(loc05, 'LOC_05 must exist');

  // LOC_04 sạch ghi chú "(Cảnh 5: Hiên trước cửa chính)" ở nameVi, settingDnaVi và core.evidence
  assert.doesNotMatch(loc04.nameVi, /Cảnh\s*5|Hiên trước/i);
  assert.doesNotMatch(loc04.settingDnaVi, /Cảnh\s*5|Hiên trước/i);
  const step4 = buildStep4ScriptResult(parsed, {
    contentGenre: 'moral_family_drama' as any,
    formatId: 'dramatic_dialogue'
  });
  const evidenceArr = Array.isArray(step4.core.evidence) ? step4.core.evidence.map(String) : [];
  assert.ok(evidenceArr.every((ev) => !/Cảnh\s*5|Hiên trước/i.test(ev)));

  // LOC_04 giữ đúng bàn ăn đá trắng chân đồng, mâm cơm, tivi, tủ gỗ (không rơi về preset sofa/ấm trà)
  const loc04Spec = resolveConcreteLocationSpec(
    {
      id: loc04.code,
      nameVi: loc04.nameVi,
      settingDnaVi: loc04.settingDnaVi,
      settingDnaEn: loc04.settingDnaEn,
      lightingTimeEn: loc04.lightingTimeEn,
      keyPropsEn: loc04.keyPropsEn,
      colorPaletteEn: loc04.colorPaletteEn
    } as any,
    'Visual Style: authentic Vietnamese TV drama. Camera & Lens: 35mm lens. Lighting & Color Grade: warm natural tone.'
  );
  assert.match(loc04Spec.settingDnaEn, /white marble dining table with gray veins and gold-bronze legs/i);
  assert.match(loc04Spec.settingDnaEn, /meal tray/i);
  assert.match(loc04Spec.settingDnaEn, /television/i);
  assert.match(loc04Spec.settingDnaEn, /wooden cabinet/i);
  assert.doesNotMatch(loc04Spec.settingDnaEn, /wooden sofa set|teapot|tea set/i);
  assert.doesNotMatch(loc04Spec.lightingTimeEn, /Visual Style:|Camera & Lens:|MASTER STYLE/i);

  // LOC_05: không dính nội thất LOC_04, nhận đúng hiên ngoài + cửa chính đã khép + ánh sáng ban ngày
  assert.doesNotMatch(loc05.settingDnaVi, /bàn ăn|mâm cơm|tivi|tủ gỗ/i);
  assert.match(loc05.settingDnaVi, /hiên ngoài|cửa chính đã khép/i);
  assert.match(loc05.settingDnaVi, /Trưa cuối tuần/i);

  const loc05Safe = buildSafeLocationPromptEn({
    id: 'loc_05',
    channelId: 'ch_1',
    ownerId: 'uid_1',
    code: loc05.code,
    nameVi: loc05.nameVi,
    settingDnaVi: loc05.settingDnaVi,
    settingDnaEn: '',
    lightingTimeEn: '',
    keyPropsEn: '',
    colorPaletteEn: '',
    negativeTraitsEn: '',
    isLocked: false,
    createdAt: '',
    updatedAt: ''
  });
  assert.match(loc05Safe.settingEn, /semi-outdoor front porch/i);
  assert.match(loc05Safe.settingEn, /closed wooden main doorway/i);
  assert.match(loc05Safe.lightingEn, /soft natural outdoor daylight\/shade under porch eaves/i);
  assert.doesNotMatch(loc05Safe.lightingEn, /night|indoor/i);

  const loc05Plate = buildEmptyLocationPlatePromptEn(
    {
      code: loc05.code,
      nameVi: loc05.nameVi,
      settingDnaVi: loc05.settingDnaVi,
      settingDnaEn: loc05.settingDnaEn,
      lightingTimeEn: loc05.lightingTimeEn,
      keyPropsEn: loc05.keyPropsEn,
      colorPaletteEn: loc05.colorPaletteEn,
      negativeTraitsEn: ''
    } as any,
    {
      aspectRatio: '16:9',
      styleLock: {
        enabled: true,
        styleNameVi: 'Phim gia đình Việt',
        visualStyleEn: 'naturalistic Vietnamese TV drama',
        cameraLensEn: '35mm cinema lens',
        lightingColorGradeEn: 'soft balanced warm daylight',
        negativeStyleEn: 'cartoon',
        updatedAt: ''
      }
    }
  );
  const loc05Spec = resolveConcreteLocationSpec(
    {
      id: loc05.code,
      nameVi: loc05.nameVi,
      settingDnaVi: loc05.settingDnaVi,
      settingDnaEn: loc05.settingDnaEn,
      lightingTimeEn: loc05.lightingTimeEn,
      keyPropsEn: loc05.keyPropsEn,
      colorPaletteEn: loc05.colorPaletteEn
    } as any,
    'Visual Style: authentic Vietnamese TV drama. Camera & Lens: 35mm lens. Lighting & Color Grade: warm natural tone.'
  );
  assert.match(loc05Spec.settingDnaEn, /semi-outdoor.*front porch/i);
  assert.match(loc05Spec.settingDnaEn, /closed wooden main door/i);
  assert.match(loc05Spec.lightingTimeEn, /Soft natural outdoor daylight and gentle shade under porch eaves/i);
  assert.doesNotMatch(loc05Spec.lightingTimeEn, /Visual Style:|Camera & Lens:|MASTER STYLE/i);

  assert.match(loc05Plate, /semi-outdoor.*front porch/i);
  const lightingSectionMatch = loc05Plate.match(/LIGHTING & TIME OF DAY:\n([^\n]+)/i);
  assert.ok(lightingSectionMatch, 'Empty plate must have LIGHTING & TIME OF DAY');
  assert.match(lightingSectionMatch![1], /daylight|porch eaves/i);
  assert.doesNotMatch(lightingSectionMatch![1], /Visual Style:|Camera & Lens:|Lighting & Color Grade:/i);
  assert.equal((loc05Plate.match(/MASTER STYLE & COLOR LOCK:/g) || []).length, 1);

  console.log('\n--- MẪU PHẦN 1 (MAI / PHONG / TUẤN) ---');
  console.log('[CHAR_15 Mai · Phần A]\n' + maiPartA.split('\n\n').slice(1, 4).join('\n'));
  console.log('[CHAR_16 Phong · Phần A]\n' + phongPartA.split('\n\n').slice(1, 4).join('\n'));
  console.log('[CHAR_16 Phong · Phần B]\n' + phongPartB.split('\n\n').slice(1, 4).join('\n'));
  console.log('[CHAR_17 Tuấn · Phần A]\n' + tuanPartA.split('\n\n').slice(1, 4).join('\n'));
  console.log('\n--- MẪU PHẦN 2 (LOC_04 / LOC_05) ---');
  console.log('[LOC_04 spec]', JSON.stringify(loc04Spec));
  console.log('[LOC_05 plate]\n' + loc05Plate);
});

