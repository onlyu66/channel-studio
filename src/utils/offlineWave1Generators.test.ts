import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOfflineTurnsFromScript,
  buildSafeCharacterPromptEn,
  chunkShotsForEnrich,
  countWords,
  createStableOfflineChainIds,
  enforceFramingRulesForShot,
  extractPhysicalLocationDescriptionVi,
  generateOfflineProductionChain,
  generateOfflineQaResult,
  hasVietnameseDiacritics,
  isEligibleForStaticKenBurns,
  mapStageDirectionAndEmotionToEnglish,
  QUOTA_SAVER_MAX_WORDS_PER_CLIP,
  runSequentialShotEnrich,
  sanitizeToneEn,
  wrapCaptionMaxTwoLines,
  type OfflineGeneratedMeta
} from './offlineWave1Generators';
import { syncImageAndVideoStoryboards } from './cleanFrameStoryboard';
import { buildMultiPlatformExternalRenderPack } from './sceneConsistencyEngine';
import { getMuseWorkflowTemplate } from '../config/museExportTemplates';
import {
  buildGenderMapFromCharacters,
  CACHE_SCHEMA_VERSION,
  clearTranslateOfflineCache,
  normalizePronounsByCast,
  postprocessEnTranslation,
  preprocessViTextForTranslation,
  repairPronounsByCharGender,
  setTranslateEnvForTest
} from './translateOfflineService';
import { synthesizeDefaultVisualProfile } from './characterContinuity';
import { parseAndValidateImportedAgentJson } from './agentJsonImportHelper';
import type {
  AgentOutput,
  CalendarItem,
  ChannelCharacter,
  ChannelLocation
} from '../types/domain';

const SAMPLE_ITEM: CalendarItem = {
  id: 'item_wave1_demo',
  ownerId: 'uid_test',
  channelId: 'chan_test',
  day: 1,
  topic: 'Đêm giao thừa giữ con dâu trong nhà',
  formatId: 'short_vertical',
  goal: 'giữ chân',
  pillar: 'Chuyện gia đình',
  origin: 'manual',
  status: 'idea',
  basedOn: { script: 2 },
  publishedAt: null,
  publishedUrl: null,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  schemaVersion: 1
};

const CHARS_EMPTY_EN: ChannelCharacter[] = [
  {
    id: 'char_1',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_01',
    name: 'Lan',
    roleVi: 'Con dâu mang thai 28 tuổi',
    visualDnaVi: 'Phụ nữ Việt Nam 28 tuổi, tóc buộc thấp, dáng gầy',
    visualDnaEn: '',
    defaultOutfitEn: '',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  },
  {
    id: 'char_2',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_02',
    name: 'Bà Tuyết',
    roleVi: 'Mẹ chồng 58 tuổi nghiêm nghị',
    visualDnaVi: 'Bà già 58 tuổi tóc búi cao, vẻ mặt khó tính',
    visualDnaEn: '',
    defaultOutfitEn: '',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  }
];

const LOCS_EMPTY_EN: ChannelLocation[] = [
  {
    id: 'loc_1',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'LOC_01',
    nameVi: 'Phòng khách đêm giao thừa',
    settingDnaVi: 'Phòng khách nhà cấp bốn nông thôn có bàn gỗ cũ và tivi nhỏ',
    settingDnaEn: '',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  },
  {
    id: 'loc_2',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'LOC_02',
    nameVi: 'Sân trước nhà',
    settingDnaVi: 'Khoảng sân gạch nhỏ ngoài cửa gỗ ban đêm',
    settingDnaEn: '',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  }
];

const LONG_LINE_OVER_7_5S =
  'Mẹ ơi con xin mẹ mở cửa cho vợ chồng con ra viện ngay lúc này chứ nếu để lâu thêm chút nữa thì cả mẹ lẫn đứa bé trong bụng sẽ nguy hiểm mất thôi mẹ ơi';

const SAMPLE_SCRIPT_OUTPUT: AgentOutput = {
  id: 'out_script_v2',
  ownerId: 'uid_test',
  channelId: 'chan_test',
  agentId: 'script',
  itemId: SAMPLE_ITEM.id,
  version: 2,
  status: 'approved',
  inherited: false,
  notes: 'Kịch bản mẫu',
  contextSent: '',
  inputHash: 'h_script_2',
  basedOn: {},
  platformIdAtCreation: 'tiktok',
  result: {
    core: {
      raw_convert_meta: {
        sceneLocations: [
          { scene_no: 1, location_code: 'LOC_01' },
          { scene_no: 2, location_code: 'LOC_02' }
        ]
      }
    },
    platform: {
      dialogue_lines: [
        {
          scene_no: 1,
          speaker_code: 'SILENT',
          speaker_name: 'Hành động',
          emotion_tone: 'Căng thẳng',
          stage_direction: 'Cửa bật mở trong gió lạnh, tivi nhấp nháy.',
          line_vi: ''
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Lan',
          emotion_tone: 'Hoảng hốt',
          stage_direction: 'Ôm bụng bầu ngồi trên ghế.',
          line_vi: 'Mẹ ơi con đau bụng lắm.'
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Lan',
          emotion_tone: 'Hoảng hốt',
          stage_direction: '',
          line_vi: 'Chắc sắp sinh rồi mẹ ơi.'
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_02',
          speaker_name: 'Bà Tuyết',
          emotion_tone: 'Nghiêm nghị',
          stage_direction: 'Đứng chắn trước cửa.',
          line_vi: 'Chưa qua giao thừa không ai được ra khỏi nhà.'
        },
        {
          scene_no: 2,
          speaker_code: 'CHAR_01',
          speaker_name: 'Lan',
          emotion_tone: 'Đau đớn',
          stage_direction: 'Khuỵu xuống nắm tay chồng.',
          line_vi: LONG_LINE_OVER_7_5S
        },
        {
          scene_no: 2,
          speaker_code: 'SILENT',
          speaker_name: 'Hành động',
          emotion_tone: 'Cao trào',
          stage_direction: 'Cả hai im lặng nín thở nghe tiếng pháo hoa.',
          line_vi: ''
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  },
  createdAt: '2026-12-30T00:00:00.000Z',
  approvedAt: '2026-12-30T00:00:00.000Z',
  schemaVersion: 1
};

test('Wave 1 full chain 6 -> 6c validates with 0 schema errors and zero Vietnamese leaks when Bible lacks *En', async () => {
  const existingApproved: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'out_img_old_approved',
    agentId: 'image_gen',
    version: 1,
    status: 'approved'
  };

  const fixedIds = createStableOfflineChainIds(SAMPLE_ITEM.id);
  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT, existingApproved],
    characters: CHARS_EMPTY_EN,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'smart_turn',
    chainIds: fixedIds,
    nowIso: '2026-12-30T01:00:00.000Z'
  });

  // Kiểm tra cố định ID + liên kết chuỗi + bảo vệ bản approved
  assert.equal(chain.production.id, fixedIds.productionOutputId);
  assert.equal(chain.imageGen.id, fixedIds.imageGenOutputId);
  assert.equal(chain.videoGen.id, fixedIds.videoGenOutputId);
  assert.equal(chain.videoEdit.id, fixedIds.videoEditOutputId);
  assert.match(chain.production.id, /^out_off_6_/);
  assert.match(chain.imageGen.id, /^out_off_6a_/);
  assert.match(chain.videoGen.id, /^out_off_6b_/);
  assert.match(chain.videoEdit.id, /^out_off_6c_/);
  assert.deepEqual(chain.existingApprovedSteps, ['image_gen']);
  assert.equal(chain.production.status, 'draft');
  assert.equal(chain.imageGen.status, 'draft');
  assert.equal(chain.videoGen.status, 'draft');
  assert.equal(chain.videoEdit.status, 'draft');
  assert.ok(chain.itemUpdatePatch);
  assert.equal(chain.itemUpdatePatch?.status, 'in_progress');

  // Kiểm tra không lọt dấu tiếng Việt vào base_prompt_en / motion_prompt_en
  const imgMeta = chain.imageGen.result.core?.offline_generated_meta as OfflineGeneratedMeta;
  assert.ok(imgMeta.needsEnPolish > 0);
  const sceneImages = chain.imageGen.result.platform?.scene_images as Array<Record<string, unknown>>;
  for (const img of sceneImages) {
    assert.equal(hasVietnameseDiacritics(String(img.base_prompt_en || '')), false, `Vietnamese leaked in 6a prompt: ${img.base_prompt_en}`);
  }
  const sceneClips = chain.videoGen.result.platform?.scene_clips as Array<Record<string, unknown>>;
  for (const clip of sceneClips) {
    assert.equal(hasVietnameseDiacritics(String(clip.motion_prompt_en || '')), false, `Vietnamese leaked in 6b motion: ${clip.motion_prompt_en}`);
  }

  // Kiểm tra JSON schema validator (0 lỗi) cho 6, 6a, 6b, 6c
  for (const out of [chain.production, chain.imageGen, chain.videoGen, chain.videoEdit]) {
    const validated = parseAndValidateImportedAgentJson({
      rawText: JSON.stringify(out.result),
      agentId: out.agentId,
      itemId: SAMPLE_ITEM.id,
      allChannelOutputs: [SAMPLE_SCRIPT_OUTPUT, chain.production, chain.imageGen, chain.videoGen, chain.videoEdit],
      channelCharacters: CHARS_EMPTY_EN,
      channelLocations: LOCS_EMPTY_EN
    });
    assert.equal(
      validated.errors.length,
      0,
      `Schema validation errors for ${out.agentId}: ${validated.errors.map((e) => `${e.path}: ${e.messageVi}`).join('; ')}`
    );
  }

  // Kiểm tra Step 7 QA Offline không đánh rớt cứng (high) chỉ vì thiếu AI polish *En
  const qa = generateOfflineQaResult({
    scriptResult: SAMPLE_SCRIPT_OUTPUT.result,
    imageGenResult: chain.imageGen.result,
    videoGenResult: chain.videoGen.result,
    videoEditResult: chain.videoEdit.result,
    characters: CHARS_EMPTY_EN
  });
  const qaValidation = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(qa.result),
    agentId: 'qa',
    itemId: SAMPLE_ITEM.id,
    allChannelOutputs: [SAMPLE_SCRIPT_OUTPUT],
    channelCharacters: CHARS_EMPTY_EN,
    channelLocations: LOCS_EMPTY_EN
  });
  assert.equal(qaValidation.errors.length, 0);
  const qaIssues = qa.result.platform?.issues as Array<{ severity: string; text: string }>;
  assert.equal(qaIssues.filter((i) => i.severity === 'high').length, 0);
  assert.ok(qaIssues.some((i) => i.severity === 'medium' && /> 7\.5s/.test(i.text)));
});

test('Smart Turn Grouping merges consecutive lines <= 7.5s, preserves SILENT and long single lines, and keeps 1-1 shot_code on toggle', async () => {
  const smartTurns = buildOfflineTurnsFromScript({
    scriptResult: SAMPLE_SCRIPT_OUTPUT.result,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'smart_turn'
  });
  const oneLineTurns = buildOfflineTurnsFromScript({
    scriptResult: SAMPLE_SCRIPT_OUTPUT.result,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });

  // 2 câu ngắn liên tiếp của CHAR_01 trong Cảnh 1 phải được gộp lại ở smart_turn
  assert.equal(oneLineTurns.length, 6);
  assert.equal(smartTurns.length, 5);

  // Beat SILENT luôn tách riêng 2.0–3.5s
  const silentTurns = smartTurns.filter((t) => t.isSilent);
  assert.equal(silentTurns.length, 2);
  for (const s of silentTurns) {
    assert.ok(s.estimatedDurationSec >= 2.0 && s.estimatedDurationSec <= 3.5);
  }

  // Câu thoại đơn > 7.5s giữ nguyên 1 clip độc lập không cắt ngang
  const longTurn = smartTurns.find((t) => t.combinedLineVi === LONG_LINE_OVER_7_5S);
  assert.ok(longTurn);
  assert.equal(longTurn?.isLongSingleLine, true);
  assert.equal(longTurn?.sourceLineCount, 1);
  assert.ok((longTurn?.estimatedDurationSec || 0) > 7.5);

  // Toggling groupingMode trên chuỗi 6 -> 6c giữ nguyên 1-1 shot_code giữa 6a/6b/6c
  for (const gMode of ['smart_turn', 'one_line_per_shot'] as const) {
    const chain = await generateOfflineProductionChain({
      item: SAMPLE_ITEM,
      ownerId: 'uid_test',
      channelId: 'chan_test',
      platformId: 'tiktok',
      scriptOutput: SAMPLE_SCRIPT_OUTPUT,
      existingOutputs: [SAMPLE_SCRIPT_OUTPUT],
      characters: CHARS_EMPTY_EN,
      locations: LOCS_EMPTY_EN,
      groupingMode: gMode
    });
    const codes6a = (chain.imageGen.result.platform?.scene_images as Array<Record<string, unknown>>).map((r) => String(r.shot_code));
    const codes6b = (chain.videoGen.result.platform?.scene_clips as Array<Record<string, unknown>>).map((r) => String(r.shot_code));
    const codes6c = (chain.videoEdit.result.platform?.timeline_cuts as Array<Record<string, unknown>>).map((r) => String(r.shot_code));
    assert.deepEqual(codes6a, codes6b);
    assert.deepEqual(codes6b, codes6c);
  }
});

test('Step 6c enforces empty SILENT caption, mute_bgm_gap, valid sfx_cue enum, contiguous timeline, and max 2-line balanced captions', async () => {
  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT],
    characters: CHARS_EMPTY_EN,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'smart_turn',
    transitionDefault: 'cut'
  });

  const clips = chain.videoGen.result.platform?.scene_clips as Array<Record<string, unknown>>;
  const cuts = chain.videoEdit.result.platform?.timeline_cuts as Array<Record<string, unknown>>;
  const allowedSfx = new Set(['impact', 'riser', 'whoosh_soft', 'pop', 'none']);

  let sawMuteBgmGap = false;
  for (let i = 0; i < cuts.length; i += 1) {
    const cut = cuts[i];
    assert.ok(allowedSfx.has(String(cut.sfx_cue)));
    assert.equal(cut.transition_in, 'cut');
    if (i > 0) {
      assert.equal(cut.start_sec, cuts[i - 1].end_sec);
    }
    if (clips[i].speech_mode === 'silent') {
      assert.equal(cut.overlay_caption_vi, '');
      if (cut.mute_bgm_gap === true) sawMuteBgmGap = true;
    }
  }
  assert.equal(sawMuteBgmGap, true);

  const wrapped = wrapCaptionMaxTwoLines('Đây là một câu phụ đề khá dài cần phải chia thành tối đa hai dòng cân đối đẹp mắt');
  const lines = wrapped.split('\n');
  assert.ok(lines.length <= 2);
  if (lines.length === 2) {
    assert.ok(lines[1].trim().split(/\s+/).length >= 2, 'Line 2 must not have a single orphan word');
  }
});

test('runSequentialShotEnrich chunks 8-10 shots sequentially, preserves completed chunks on stop/error, and rejects Vietnamese leaks', async () => {
  // Tạo kịch bản 22 dòng khác speaker để có 22 shot
  const manyLines = Array.from({ length: 22 }, (_, i) => ({
    scene_no: Math.floor(i / 4) + 1,
    speaker_code: i % 2 === 0 ? 'CHAR_01' : 'CHAR_02',
    speaker_name: i % 2 === 0 ? 'Lan' : 'Bà Tuyết',
    emotion_tone: 'Bình tĩnh',
    stage_direction: '',
    line_vi: `Câu thoại thử nghiệm số ${i + 1} để kiểm tra chia lô.`
  }));
  const bigScript: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      ...SAMPLE_SCRIPT_OUTPUT.result,
      platform: { dialogue_lines: manyLines }
    }
  };
  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: bigScript,
    existingOutputs: [bigScript],
    characters: CHARS_EMPTY_EN,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });

  const chunks = chunkShotsForEnrich('image_gen', chain.imageGen.result, 9);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].shots.length, 9);
  assert.equal(chunks[1].shots.length, 9);
  assert.equal(chunks[2].shots.length, 4);

  // Xác minh chạy tuần tự (max in-flight === 1) + giữ lô 1 khi lô 2 bị lỗi
  let inFlight = 0;
  let maxInFlight = 0;
  const errOutcome = await runSequentialShotEnrich({
    target: 'image_gen',
    initialResult: chain.imageGen.result,
    chunkSize: 9,
    sendChunk: async (chunk) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      if (chunk.chunkIndex === 1) {
        throw new Error('Simulated timeout chunk 2');
      }
      const promptsByShotCode: Record<string, string> = {};
      for (const s of chunk.shots) {
        promptsByShotCode[s.shot_code] =
          s.shot_code === '1B'
            ? 'Tiếng Việt không hợp lệ' // phải bị lọc bỏ!
            : `Polished cinematic English prompt for ${s.shot_code} with CHAR_01 LOC_01`;
      }
      return { promptsByShotCode };
    }
  });
  assert.equal(maxInFlight, 1);
  assert.equal(errOutcome.completedChunks, 1);
  assert.ok(errOutcome.errorMessage?.includes('Simulated timeout'));

  const imgsAfterErr = errOutcome.result.platform?.scene_images as Array<Record<string, unknown>>;
  assert.equal(imgsAfterErr.find((i) => i.shot_code === '1A')?.base_prompt_en, 'Polished cinematic English prompt for 1A with CHAR_01 LOC_01');
  assert.equal(hasVietnameseDiacritics(String(imgsAfterErr.find((i) => i.shot_code === '1B')?.base_prompt_en || '')), false);

  // Xác minh dừng giữa chừng (stop flag) sau lô 1
  let stopNow = false;
  const stopOutcome = await runSequentialShotEnrich({
    target: 'image_gen',
    initialResult: chain.imageGen.result,
    chunkSize: 9,
    shouldStop: () => stopNow,
    sendChunk: async (chunk) => {
      stopNow = true;
      const promptsByShotCode: Record<string, string> = {};
      for (const s of chunk.shots) {
        promptsByShotCode[s.shot_code] = `Stopped run English prompt ${s.shot_code}`;
      }
      return { promptsByShotCode };
    }
  });
  assert.equal(stopOutcome.stoppedByUser, true);
  assert.equal(stopOutcome.completedChunks, 1);
});

test('Context-aware camera_angle enforces direct-to-camera solo angles and forbids reverse_shot on same speaker', () => {
  const scriptWithDirectAndRepeat: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_01', is_direct_to_camera: false },
            { scene_no: 3, location_code: 'LOC_01', is_direct_to_camera: true }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Buồn', stage_direction: '', line_vi: 'Mẹ ơi con đau bụng.' },
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Buồn', stage_direction: 'Quay lại nhìn.', line_vi: 'Mẹ đừng bỏ mặc con.' },
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Buồn', stage_direction: 'Chạy vào phòng.', line_vi: 'Con xin mẹ đấy.' },
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Buồn', stage_direction: 'Ngồi xuống ghế.', line_vi: 'Con mệt quá rồi.' },
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Buồn', stage_direction: 'Đứng dậy ngay.', line_vi: 'Đưa con đi viện.' },
          { scene_no: 3, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Chân thành', stage_direction: 'Nhìn thẳng ống kính nói với khán giả.', line_vi: 'Các bạn nghĩ sao về chuyện này?' },
          { scene_no: 3, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Chân thành', stage_direction: 'Nắm tay buồn bã.', line_vi: 'Hãy để lại bình luận chia sẻ cùng Lan.' },
          { scene_no: 3, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Chân thành', stage_direction: 'Đứng dậy nhìn thẳng ống kính.', line_vi: 'Cảm ơn mọi người đã lắng nghe.' },
          { scene_no: 3, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Chân thành', stage_direction: 'Quay lại nhẹ nhàng.', line_vi: 'Hẹn gặp lại ở tập sau nhé.' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const turns = buildOfflineTurnsFromScript({
    scriptResult: scriptWithDirectAndRepeat.result,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });

  // Cảnh 3 (is_direct_to_camera: true): siết dần từ đầu cảnh -> giữa -> chốt CTA
  const scene3Turns = turns.filter((t) => t.sceneNo === 3);
  assert.deepEqual(
    scene3Turns.map((t) => t.cameraAngle),
    ['medium_shot', 'medium_closeup', 'medium_closeup', 'closeup_reaction']
  );

  // Không bao giờ gán reverse_shot cho 2 shot liên tiếp cùng speaker_code
  for (let i = 1; i < turns.length; i += 1) {
    if (turns[i].speakerCode === turns[i - 1].speakerCode) {
      assert.notEqual(
        turns[i].cameraAngle,
        'reverse_shot',
        `Shot ${turns[i].shotCode} must not use reverse_shot for same speaker ${turns[i].speakerCode}`
      );
    }
  }
});

test('wrapCaptionMaxTwoLines prioritizes punctuation (! , ? . ;) near midpoint and Step 6 keeps all on_screen_text items', async () => {
  // Dấu phẩy ở 6/15 từ (40% — trong khoảng 35%–70%) -> ưu tiên ngắt ngay sau dấu phẩy
  const commaLine = 'Nam mô A Di Đà Phật, con xin các cụ rủ lòng thương cho cháu!';
  const wrappedComma = wrapCaptionMaxTwoLines(commaLine);
  assert.deepEqual(
    wrappedComma.split('\n'),
    ['Nam mô A Di Đà Phật,', 'con xin các cụ rủ lòng thương cho cháu!']
  );

  // Dấu câu ở 6/18 (33.3%) và 13/18 (72.2%) đều nằm NGOÀI 35%–70% số từ -> chia cân bằng gần giữa câu
  const prayerLine = 'Nam mô A Di Đà Phật, con xin các cụ rủ lòng thương, cho cháu sinh thuận lợi!';
  const prayerLines = wrapCaptionMaxTwoLines(prayerLine).split('\n');
  assert.equal(prayerLines.length, 2);
  assert.ok(prayerLines[0].split(' ').length >= 7 && prayerLines[1].split(' ').length >= 7);

  // Dấu chấm than ở 6/12 từ (50% — trong khoảng 35%–70%) -> ngắt ngay sau dấu !
  const exclLine = 'Mẹ ơi dừng lại ngay đi! Đưa cô ấy đi bệnh viện!';
  const wrappedExcl = wrapCaptionMaxTwoLines(exclLine);
  assert.deepEqual(
    wrappedExcl.split('\n'),
    ['Mẹ ơi dừng lại ngay đi!', 'Đưa cô ấy đi bệnh viện!']
  );

  // Kiểm tra Step 6 KHÔNG cắt cụt on_screen_text ở 12 phần tử + đẩy cảnh báo reels > 90s / shot > 7.5s vào verify_next
  const lines16 = Array.from({ length: 16 }, (_, i) => ({
    scene_no: Math.floor(i / 4) + 1,
    speaker_code: i % 2 === 0 ? 'CHAR_01' : 'CHAR_02',
    speaker_name: i % 2 === 0 ? 'Lan' : 'Bà Tuyết',
    emotion_tone: 'Bình tĩnh',
    stage_direction: '',
    line_vi:
      i === 0
        ? LONG_LINE_OVER_7_5S
        : `Mẹ ơi con nói thật với mẹ câu thứ ${i + 1}, cả nhà mình phải bình tĩnh mà lo cho cháu chứ không thể chần chừ nữa đâu.`
  }));
  // Chèn thêm 1 beat SILENT để chắc chắn bị bỏ qua trong on_screen_text
  lines16.splice(4, 0, {
    scene_no: 2,
    speaker_code: 'SILENT',
    speaker_name: 'Hành động',
    emotion_tone: 'Căng thẳng',
    stage_direction: 'Cả nhà lặng im nhìn nhau.',
    line_vi: ''
  });

  const reelsItem: CalendarItem = { ...SAMPLE_ITEM, formatId: 'reels_vertical' };
  const bigScript: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      ...SAMPLE_SCRIPT_OUTPUT.result,
      platform: { dialogue_lines: lines16 }
    }
  };
  const chain = await generateOfflineProductionChain({
    item: reelsItem,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'facebook',
    scriptOutput: bigScript,
    existingOutputs: [bigScript],
    characters: CHARS_EMPTY_EN,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });

  const onScreenText = chain.production.result.platform?.on_screen_text as string[];
  assert.equal(onScreenText.length, 16); // đủ toàn bộ 16 shot có thoại, bỏ qua SILENT
  const verifyNext = chain.production.result.verify_next || [];
  assert.ok(verifyNext.some((v) => v.includes('7.5s')), 'Expected single shot > 7.5s reminder in verify_next');
  assert.ok(verifyNext.some((v) => v.includes('90s') && v.includes('reels')), 'Expected reels > 90s reminder in verify_next');
});

test('Smart Turn Grouping merges 20-21 word consecutive dialogue pairs at 2.8 wps / 8.0s ceiling', () => {
  // Mô phỏng cặp thoại 1D + 1E (10 + 11 = 21 từ -> 7.5s <= 8.0s) và 2F + 2G (11 + 10 = 21 từ)
  const scriptPairs: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {},
      platform: {
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Lo lắng', stage_direction: '', line_vi: 'Mẹ ơi con đau bụng lắm không chịu nổi nữa' }, // 10 từ (~3.6s)
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', emotion_tone: 'Lo lắng', stage_direction: '', line_vi: 'Mẹ làm ơn gọi xe đưa con đi viện ngay' }, // 10 từ (~3.6s) => 7.2s <= 8.0s
          { scene_no: 1, speaker_code: 'CHAR_02', speaker_name: 'Bà Tuyết', emotion_tone: 'Căng thẳng', stage_direction: '', line_vi: 'Chưa qua giờ giao thừa thì không ai được phép' }, // 10 từ
          { scene_no: 2, speaker_code: 'CHAR_02', speaker_name: 'Bà Tuyết', emotion_tone: 'Nghiêm nghị', stage_direction: '', line_vi: 'Mẹ đã dặn từ sáng nay rồi mà con cứ cãi' }, // 11 từ (~3.9s)
          { scene_no: 2, speaker_code: 'CHAR_02', speaker_name: 'Bà Tuyết', emotion_tone: 'Nghiêm nghị', stage_direction: '', line_vi: 'Cứ ngồi yên trong nhà chờ thêm chút nữa đi' }, // 10 từ (~3.6s) => 7.5s <= 8.0s
          { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Căng thẳng', stage_direction: 'Không khí im lặng.', line_vi: '' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const oneLine = buildOfflineTurnsFromScript({
    scriptResult: scriptPairs.result,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });
  const smartTurn = buildOfflineTurnsFromScript({
    scriptResult: scriptPairs.result,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'smart_turn'
  });

  assert.equal(oneLine.length, 6);
  assert.equal(smartTurn.length, 4); // gộp cả 2 cặp 20-21 từ thành công
  assert.equal(smartTurn[0].sourceLineCount, 2);
  assert.equal(smartTurn[2].sourceLineCount, 2);
  assert.ok(smartTurn[0].estimatedDurationSec <= 8.0);
  assert.ok(smartTurn[2].estimatedDurationSec <= 8.0);
});

test('6a fixes: Bà Tuyết female gender, accurate stage_direction characters_present (2I/2C/2G), pregnant action guard, no "shot shot", clean cover punctuation, rural style guard', async () => {
  // 1) Giới tính nữ chính xác cho Bà Tuyết (nữ 58 tuổi, Mẹ chồng) ở cả 6a fallback và characterContinuity
  const baTuyet: ChannelCharacter = {
    id: 'c_12',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_12',
    name: 'Bà Tuyết (Mẹ chồng)',
    roleVi: 'nữ, 58 tuổi — Mẹ chồng nghiêm nghị',
    visualDnaVi: 'Phụ nữ Việt Nam 58 tuổi, tóc búi thấp',
    visualDnaEn: '',
    defaultOutfitEn: '',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  };
  const hanh: ChannelCharacter = {
    id: 'c_06',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_06',
    name: 'Hạnh',
    roleVi: 'nữ, 27 tuổi — Con dâu mang thai',
    visualDnaVi: 'Phụ nữ Việt Nam 27 tuổi, mang thai 8 tháng',
    visualDnaEn: '',
    defaultOutfitEn: '',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  };
  const dung: ChannelCharacter = {
    id: 'c_13',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_13',
    name: 'Dũng',
    roleVi: 'nam, 30 tuổi — Chồng Hạnh',
    visualDnaVi: 'Đàn ông Việt Nam 30 tuổi, tóc ngắn gọn',
    visualDnaEn: '',
    defaultOutfitEn: '',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    schemaVersion: 1
  };

  const fallback6a = buildSafeCharacterPromptEn(baTuyet);
  assert.match(fallback6a.dnaEn, /58-year-old Vietnamese woman/i);
  assert.doesNotMatch(fallback6a.dnaEn, /\bman\b/i);

  const synthBaTuyet = synthesizeDefaultVisualProfile({
    name: 'Bà Tuyết',
    roleVi: 'nữ, 58 tuổi',
    code: 'CHAR_12'
  });
  assert.match(synthBaTuyet.visualDnaEn, /58-year-old Vietnamese woman/i);
  assert.doesNotMatch(synthBaTuyet.visualDnaEn, /\bman\b/i);

  // 2) Quét stage_direction cho 2I, 2C, 2G + chặn gán nhầm clutching pregnant belly cho nam
  const ruralLoc: ChannelLocation = {
    ...LOCS_EMPTY_EN[0],
    code: 'LOC_01',
    nameVi: 'Phòng khách nhà cấp 4 nông thôn',
    settingDnaVi: 'Phòng khách nhà cấp 4 nông thôn mộc mạc'
  };
  const script6a: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [{ scene_no: 2, location_code: 'LOC_01', is_direct_to_camera: false }]
        }
      },
      platform: {
        dialogue_lines: [
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Lo lắng', stage_direction: 'Chạy vào hét lên.', line_vi: 'Vợ ơi anh về rồi đây!' }, // 2A establishing_wide (no pregnant belly!)
          { scene_no: 2, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Mệt mỏi', stage_direction: 'Ngồi trên ghế gỗ thở dài.', line_vi: 'Em vẫn còn thấy mệt lắm.' }, // 2B medium_two_shot (auto-add CHAR_13)
          { scene_no: 2, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Đau đớn', stage_direction: 'Ôm bụng bầu nhăn mặt, ngoái nhìn Dũng.', line_vi: 'Anh ơi con đau quá.' }, // 2C -> [CHAR_06, CHAR_13] + prefix CHAR_06 clutching pregnant belly
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Căng thẳng', stage_direction: 'Dũng bước lại đứng cạnh bà Tuyết.', line_vi: 'Mẹ ơi mở cửa ra đi.' }, // 2D -> [CHAR_13, CHAR_12]
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Quyết đoán', stage_direction: 'Dũng đỡ lưng Hạnh bước ra cửa.', line_vi: 'Đi viện ngay em nhé.' }, // 2E -> [CHAR_13, CHAR_06]
          { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Lặng người', stage_direction: 'Bà Tuyết đứng lặng nhìn theo trong im lặng.', line_vi: '' }, // 2F (giống case 2I) -> [CHAR_12]
          { scene_no: 2, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: 'Trầm lắng', stage_direction: '', line_vi: 'Trời ơi, tao sai rồi...' } // 2G -> giúp CHAR_12 thuộc activeScriptCharacters
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const itemWithTrailingComma: CalendarItem = {
    ...SAMPLE_ITEM,
    topic: 'Đêm giao thừa giữ con dâu, mẹ chồng hối hận'
  };

  const chain = await generateOfflineProductionChain({
    item: itemWithTrailingComma,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: script6a,
    existingOutputs: [script6a],
    characters: [hanh, baTuyet, dung],
    locations: [ruralLoc],
    styleLock: {
      enabled: true,
      styleNameVi: 'Drama Việt',
      visualStyleEn: 'authentic middle-class Vietnamese urban home interiors, ceramic tiled floors, urban interiors, warm tungsten light',
      updatedAt: '2026-12-30T00:00:00.000Z'
    },
    groupingMode: 'one_line_per_shot'
  });

  const imgs = chain.imageGen.result.platform?.scene_images as Array<Record<string, unknown>>;
  const byCode = new Map(imgs.map((i) => [String(i.shot_code), i]));

  // 2B medium_two_shot đối thoại -> tự động thêm người đối thoại liền kề CHAR_13
  assert.equal(byCode.get('2B')?.camera_angle, 'medium_two_shot');
  assert.deepEqual(byCode.get('2B')?.characters_present, ['CHAR_06', 'CHAR_13']);
  assert.deepEqual(byCode.get('2D')?.characters_present, ['CHAR_13', 'CHAR_12']);
  assert.deepEqual(byCode.get('2E')?.characters_present, ['CHAR_13', 'CHAR_06']);
  assert.deepEqual(byCode.get('2F')?.characters_present, ['CHAR_12']);

  // 2A (Dũng nói "Vợ ơi...") không bị gán nhầm clutching pregnant belly
  assert.doesNotMatch(String(byCode.get('2A')?.base_prompt_en || ''), /pregnant belly/i);
  // 2C có 2 nhân vật thì phải ghi rõ CHAR_06 clutching pregnant belly
  assert.deepEqual(byCode.get('2C')?.characters_present, ['CHAR_06', 'CHAR_13']);
  assert.match(String(byCode.get('2C')?.base_prompt_en || ''), /CHAR_06 clutching pregnant belly/i);

  // Không bao giờ lặp "shot shot" và không chèn "urban home interiors" hay cắt cụt "middle-class Vietnamese," cho bối cảnh nông thôn
  for (const img of imgs) {
    const prompt = String(img.base_prompt_en || '');
    assert.doesNotMatch(prompt, /\bshot\s+shot\b/i, `Duplicate "shot shot" in ${img.shot_code}: ${prompt}`);
    assert.doesNotMatch(prompt, /urban\s+(?:home\s+)?interiors/i, `Rural style conflict in ${img.shot_code}: ${prompt}`);
    assert.doesNotMatch(prompt, /middle-class Vietnamese,/i, `Truncated style phrase in ${img.shot_code}: ${prompt}`);
    assert.match(prompt, /authentic rural Vietnamese home interiors, ceramic tiled floors, warm tungsten light/i, `Expected clean rural style phrasing in ${img.shot_code}: ${prompt}`);
  }

  // Cover overlay không có dấu phẩy thừa cuối câu
  const cover = chain.imageGen.result.platform?.cover_image as Record<string, unknown>;
  assert.doesNotMatch(String(cover.overlay_text_vi || ''), /[,;:]+$/);
  assert.equal(String(cover.overlay_text_vi || ''), 'Đêm giao thừa giữ con dâu');
});

test('6b fixes: shared pregnant action guard (2A), no duplicate "speaking naturally", clean tone grammar, SILENT CHAR_XX subjects, direct-to-camera without handheld, high-tension handheld, and verify_next polish reminder', async () => {
  const hanh: ChannelCharacter = {
    id: 'c_hanh',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_06',
    name: 'Hạnh',
    roleVi: 'Con dâu mang bầu',
    visualDnaVi: 'Nữ 27 tuổi, đang mang thai 8 tháng',
    visualDnaEn: '27-year-old Vietnamese pregnant woman',
    defaultOutfitEn: 'soft beige maternity dress',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const baTuyet: ChannelCharacter = {
    id: 'c_tuyet',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_12',
    name: 'Bà Tuyết',
    roleVi: 'Mẹ chồng',
    visualDnaVi: 'Nữ 58 tuổi, nét mặt nghiêm nghị',
    visualDnaEn: '58-year-old Vietnamese woman',
    defaultOutfitEn: 'dark floral house blouse',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const dung: ChannelCharacter = {
    id: 'c_dung',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_13',
    name: 'Dũng',
    roleVi: 'Người chồng',
    visualDnaVi: 'Nam 30 tuổi, dáng gầy',
    visualDnaEn: '30-year-old Vietnamese man',
    defaultOutfitEn: 'simple navy t-shirt',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const ruralLoc: ChannelLocation = {
    id: 'l_rural',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'LOC_01',
    nameVi: 'Nhà cấp 4 nông thôn',
    settingDnaVi: 'Phòng khách nhà cấp 4 nông thôn đơn sơ',
    settingDnaEn: 'modest rural Vietnamese house interior',
    lightingTimeEn: 'warm tungsten bulb lighting',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };

  const script6b: AgentOutput = {
    id: 'out_script_6b',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    itemId: SAMPLE_ITEM.id,
    agentId: 'script',
    version: 1,
    status: 'approved',
    basedOn: {},
    inherited: false,
    notes: '',
    createdAt: '2026-12-30T00:00:00.000Z',
    approvedAt: '2026-12-30T00:00:00.000Z',
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_01', is_direct_to_camera: false },
            { scene_no: 2, location_code: 'LOC_01', is_direct_to_camera: false },
            { scene_no: 3, location_code: 'LOC_01', is_direct_to_camera: true }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          // 1A: 2 nhân vật (CHAR_13 nói, CHAR_06 bầu) + stage_direction có cả 2 hành động
          { scene_no: 1, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Hoảng loạn', stage_direction: 'Dũng chạy vào, Hạnh ôm bụng bầu đau đẻ.', line_vi: 'Mẹ ơi vợ con sắp sinh rồi!' },
          // 1B: trống stage_direction -> không được lặp "speaking naturally", trống emotion_tone -> không được lặp "emotion tone"
          { scene_no: 1, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: '', stage_direction: '', line_vi: 'Chưa tới giờ lành thì không được đi!' },
          // 1C: SILENT có 1 nhân vật chưa rõ trong từ điển -> tăng needsEnPolish
          { scene_no: 1, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Căng thẳng', stage_direction: 'Bà Tuyết đập mạnh chiếc bát sứ xuống bàn gỗ.', line_vi: '' },
          // 1D: CHAR_06 nói nhưng hành động chắn cửa là của Bà Tuyết (CHAR_12)
          { scene_no: 1, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Lo lắng', stage_direction: 'Hạnh ôm bụng bầu, bà Tuyết đứng chắn trước cửa.', line_vi: 'Mẹ cho con đi viện đi mà!' },
          // 2A: chỉ có CHAR_13 (Dũng) nhưng stage_direction nhắc "ôm bụng" -> cấm gán pregnant belly cho CHAR_13
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Gấp gáp', stage_direction: 'Ôm bụng vì quá hoảng hốt.', line_vi: 'Vợ ơi anh đưa em đi ngay!' },
          // 2B: bình thường
          { scene_no: 2, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Bình tĩnh', stage_direction: '', line_vi: 'Em ráng chịu được một chút.' },
          // 2C: SILENT 2 nhân vật
          { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Căng thẳng', stage_direction: 'Dũng đứng cạnh bà Tuyết nhìn nhau lặng người.', line_vi: '' },
          // 2D: thoại cao trào giữa cảnh (phẫn nộ)
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Phẫn nộ', stage_direction: '', line_vi: 'Con không nghe lời mê tín đó nữa!' },
          // 2E: SILENT 1 nhân vật với mô tả ánh sáng/bối cảnh (pháo hoa -> "subtle distant night glow...")
          { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Căng thẳng', stage_direction: 'Bà Tuyết nghe tiếng pháo hoa ngoài trời.', line_vi: '' },
          // 2F: chỉ dẫn khuyết chủ ngữ mở đầu bằng động từ -> Hạnh là tân ngữ, hành động phải gắn vào CHAR_13 Dũng
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Quyết đoán', stage_direction: '(đỡ lưng Hạnh dậy, nắm tay vợ)', line_vi: 'Đi viện ngay em nhé.' },
          // 2G: chỉ dẫn khuyết chủ ngữ mở đầu bằng động từ -> Dũng là tân ngữ, hành động chặn phải gắn vào CHAR_12 Bà Tuyết
          { scene_no: 2, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: 'Gay gắt', stage_direction: '(chặn trước mặt Dũng)', line_vi: 'Mày không được bước qua cửa!' },
          // Cảnh 3 trực diện ống kính (kể cả khi emotion gay gắt/căng thẳng vẫn KHÔNG được handheld)
          { scene_no: 3, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Căng thẳng', stage_direction: 'Nhìn thẳng ống kính.', line_vi: 'Chuyện gia đình cần đặt tính mạng lên đầu.' },
          { scene_no: 3, speaker_code: 'CHAR_06', speaker_name: 'Hạnh', emotion_tone: 'Gay gắt', stage_direction: '', line_vi: 'Đừng vì hủ tục mà đánh đổi con cái.' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: script6b,
    existingOutputs: [script6b],
    characters: [hanh, baTuyet, dung],
    locations: [ruralLoc],
    groupingMode: 'one_line_per_shot'
  });

  const clips = chain.videoGen.result.platform?.scene_clips as Array<Record<string, unknown>>;
  const byCode = new Map(clips.map((c) => [String(c.shot_code), c]));

  // 1. 2A (chỉ có CHAR_13 Dũng) không được chứa pregnant belly
  assert.deepEqual(byCode.get('2A')?.characters_present, ['CHAR_13']);
  assert.doesNotMatch(String(byCode.get('2A')?.motion_prompt_en || ''), /pregnant belly/i);

  // 1A (có CHAR_06 bầu + CHAR_13 nói) phải tách riêng hành động: Dũng hurrying, CHAR_06 clutching pregnant belly
  const mp1A = String(byCode.get('1A')?.motion_prompt_en || '');
  assert.match(mp1A, /hurrying briskly through the doorway/i);
  assert.match(mp1A, /while CHAR_06 is clutching pregnant belly/i);

  // 1D (CHAR_06 nói, Bà Tuyết CHAR_12 đứng chắn cửa) không được gắn "blocking the doorway" trực tiếp cho CHAR_06
  const mp1D = String(byCode.get('1D')?.motion_prompt_en || '');
  assert.match(mp1D, /on CHAR_06 speaking naturally/i);
  assert.match(mp1D, /while CHAR_12 is standing firmly blocking the doorway/i);
  assert.doesNotMatch(mp1D, /on CHAR_06 speaking naturally[^,]*,\s*standing firmly blocking the doorway/i);

  // 2F & 2G (chỉ dẫn khuyết chủ ngữ mở đầu bằng động từ -> tên sau động từ là tân ngữ, không đẩy sang "while CHAR_XX is...")
  const mp2F = String(byCode.get('2F')?.motion_prompt_en || '');
  assert.match(mp2F, /on CHAR_13 speaking naturally.*holding hands protectively/i);
  assert.doesNotMatch(mp2F, /while CHAR_06 is/i);

  const mp2G = String(byCode.get('2G')?.motion_prompt_en || '');
  assert.match(mp2G, /on CHAR_12 speaking naturally.*standing firmly in the way/i);
  assert.doesNotMatch(mp2G, /while CHAR_13 is/i);

  // 2. Không clip nào lặp "speaking naturally", không chứa "emotion tone", đúng ngữ pháp "in a <tone> tone"
  for (const clip of clips) {
    const mp = String(clip.motion_prompt_en || '');
    const speakingCount = (mp.match(/speaking naturally/gi) || []).length;
    assert.ok(speakingCount <= 1, `Duplicate "speaking naturally" in ${clip.shot_code}: ${mp}`);
    assert.doesNotMatch(mp, /\bemotion\s+tone\b/i, `Duplicate "emotion tone" in ${clip.shot_code}: ${mp}`);
    if (clip.speech_mode === 'on_camera_lipsync') {
      assert.match(mp, /speaking naturally \(.+, Northern Vietnamese accent\)/i, `Bad grammar in ${clip.shot_code}: ${mp}`);
      assert.doesNotMatch(mp, /speaking naturally with /i);
    }
  }
  assert.match(String(byCode.get('1B')?.motion_prompt_en || ''), /speaking naturally \(natural restrained, Northern Vietnamese accent\)/i);

  // 3. Clip SILENT (1C, 2C, 2E) bắt buộc nêu rõ toàn bộ mã CHAR_XX trong characters_present
  assert.match(String(byCode.get('1C')?.motion_prompt_en || ''), /\bCHAR_12\b/);
  assert.match(String(byCode.get('2C')?.motion_prompt_en || ''), /\bCHAR_13\b/);
  assert.match(String(byCode.get('2C')?.motion_prompt_en || ''), /\bCHAR_12\b/);
  const mp2E = String(byCode.get('2E')?.motion_prompt_en || '');
  assert.match(mp2E, /\bCHAR_12\s+standing quietly in frame,\s*subtle distant night glow outside the window/i);
  assert.doesNotMatch(mp2E, /speaking naturally/i);

  // 4. Cảnh 3 trực diện ống kính: tuyệt đối KHÔNG dùng handheld
  const scene3Clips = clips.filter((c) => Number(c.scene) === 3);
  assert.equal(scene3Clips.length, 2);
  for (const c3 of scene3Clips) {
    const cm = String(c3.camera_movement || '');
    assert.ok(
      cm === 'Slow gentle push-in' || cm === 'Steady subtle breathing camera',
      `Unexpected camera_movement in direct-to-camera scene 3: ${cm}`
    );
    assert.doesNotMatch(cm, /handheld/i);
  }

  // 5. Cao trào theo cảm xúc (2D: Phẫn nộ) phải có "Subtle tense handheld push-in"
  assert.equal(byCode.get('2D')?.camera_movement, 'Subtle tense handheld push-in');

  // 6. verify_next phải có dòng nhắc khi needsEnPolish > 0
  const meta6b = chain.videoGen.result.core?.offline_generated_meta as { needsEnPolish?: number };
  assert.ok((meta6b?.needsEnPolish || 0) > 0);
  const verifyNext6b = chain.videoGen.result.verify_next || [];
  assert.ok(
    verifyNext6b.some((msg) => /AI hoàn thiện/.test(String(msg)) && String(msg).includes(String(meta6b.needsEnPolish))),
    `Expected needsEnPolish reminder in verify_next, got: ${JSON.stringify(verifyNext6b)}`
  );
});

test('6a/6b strictly scope stage_direction scanning and cast_sheet to activeScriptCharacters (CHAR_06 Bà Hạnh never leaks when Step 4 only uses CHAR_09 Hạnh)', async () => {
  const baHanhUnused: ChannelCharacter = {
    id: 'c_ba_hanh_06',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_06',
    name: 'Bà Hạnh',
    roleVi: 'nữ, 60 tuổi — Mẹ chồng ở tập cũ',
    visualDnaVi: 'Phụ nữ Việt Nam 60 tuổi, tóc điểm bạc',
    visualDnaEn: '60-year-old Vietnamese woman',
    defaultOutfitEn: 'dark brown blouse',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const hanhActive: ChannelCharacter = {
    id: 'c_hanh_09',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_09',
    name: 'Hạnh',
    roleVi: 'nữ, 27 tuổi — Con dâu mang bầu',
    visualDnaVi: 'Phụ nữ Việt Nam 27 tuổi, đang mang bầu 8 tháng',
    visualDnaEn: '27-year-old Vietnamese woman, visibly pregnant',
    defaultOutfitEn: 'light blue loose knee-length maternity dress',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const baTuyet: ChannelCharacter = {
    id: 'c_tuyet_12',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_12',
    name: 'Bà Tuyết',
    roleVi: 'nữ, 58 tuổi — Mẹ chồng',
    visualDnaVi: 'Phụ nữ Việt Nam 58 tuổi, gương mặt nghiêm nghị',
    visualDnaEn: '58-year-old Vietnamese woman',
    defaultOutfitEn: 'light brown long-sleeve cotton blouse',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const dung: ChannelCharacter = {
    id: 'c_dung_13',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_13',
    name: 'Dũng',
    roleVi: 'nam, 30 tuổi — Chồng Hạnh',
    visualDnaVi: 'Nam 30 tuổi, dáng cao rắn chắc',
    visualDnaEn: '30-year-old Vietnamese man',
    defaultOutfitEn: 'slate blue-gray short-sleeve cotton t-shirt',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };

  // Đặt CHAR_06 đứng TRƯỚC CHAR_09 trong Bible để tái hiện đúng bug cướp khớp tên ngắn "Hạnh"
  const fullChannelBible = [baHanhUnused, hanhActive, baTuyet, dung];

  const scriptOutput: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_01', is_direct_to_camera: false },
            { scene_no: 2, location_code: 'LOC_01', is_direct_to_camera: false }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_09', speaker_name: 'Hạnh', emotion_tone: 'Đau đớn', stage_direction: 'Hạnh ôm bụng bầu, bà Tuyết đứng chắn cửa.', line_vi: 'Mẹ ơi con đau bụng quá!' }, // 1A
          { scene_no: 1, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: 'Gay gắt', stage_direction: 'Bà Tuyết gắt lên nhìn Hạnh.', line_vi: 'Nhịn thêm chút nữa đi!' }, // 1B (1D analog)
          { scene_no: 1, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'Căng thẳng', stage_direction: 'Hạnh cắn chặt môi bám thành ghế, Dũng đứng lặng cạnh bà Tuyết.', line_vi: '' }, // 1C (1N SILENT analog)
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Lo lắng', stage_direction: 'Dũng đỡ lưng Hạnh dậy, nắm tay vợ.', line_vi: 'Em ráng lên, anh đưa đi viện!' } // 2A
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput,
    existingOutputs: [scriptOutput],
    characters: fullChannelBible,
    locations: LOCS_EMPTY_EN,
    groupingMode: 'one_line_per_shot'
  });

  // 6a cast_sheet CHỈ được có 3 nhân vật của Bước 4: CHAR_09, CHAR_12, CHAR_13
  const castSheet = (chain.imageGen.result.core?.cast_sheet || []) as Array<Record<string, unknown>>;
  const castCodes = castSheet.map((c) => String(c.code)).sort();
  assert.deepEqual(castCodes, ['CHAR_09', 'CHAR_12', 'CHAR_13']);
  assert.ok(!castCodes.includes('CHAR_06'), 'CHAR_06 must never appear in cast_sheet');

  // 6a scene_images & cover_image TUYỆT ĐỐI không được chứa CHAR_06
  const imgs = (chain.imageGen.result.platform?.scene_images || []) as Array<Record<string, unknown>>;
  for (const img of imgs) {
    const present = (img.characters_present || []) as string[];
    assert.ok(!present.includes('CHAR_06'), `CHAR_06 leaked into 6a shot ${img.shot_code}: ${JSON.stringify(present)}`);
    assert.doesNotMatch(String(img.base_prompt_en || ''), /\bCHAR_06\b/);
  }
  const imgByCode = new Map(imgs.map((i) => [String(i.shot_code), i]));
  assert.deepEqual(imgByCode.get('1A')?.characters_present, ['CHAR_09', 'CHAR_12']);
  assert.deepEqual(imgByCode.get('1B')?.characters_present, ['CHAR_12', 'CHAR_09']);
  assert.deepEqual(imgByCode.get('1C')?.characters_present, ['CHAR_09', 'CHAR_13', 'CHAR_12']);
  assert.deepEqual(imgByCode.get('2A')?.characters_present, ['CHAR_13', 'CHAR_09']);

  const cover = chain.imageGen.result.platform?.cover_image as Record<string, unknown>;
  assert.ok(!((cover.characters_present as string[]) || []).includes('CHAR_06'));

  // 6b scene_clips TUYỆT ĐỐI không được chứa CHAR_06
  const clips = (chain.videoGen.result.platform?.scene_clips || []) as Array<Record<string, unknown>>;
  for (const clip of clips) {
    const present = (clip.characters_present || []) as string[];
    assert.ok(!present.includes('CHAR_06'), `CHAR_06 leaked into 6b clip ${clip.shot_code}: ${JSON.stringify(present)}`);
    assert.doesNotMatch(String(clip.motion_prompt_en || ''), /\bCHAR_06\b/);
  }
  const clipByCode = new Map(clips.map((c) => [String(c.shot_code), c]));
  assert.deepEqual(clipByCode.get('1C')?.characters_present, ['CHAR_09', 'CHAR_13', 'CHAR_12']);
  assert.match(String(clipByCode.get('1C')?.motion_prompt_en || ''), /\bCHAR_09\b/);
  assert.match(String(clipByCode.get('2A')?.motion_prompt_en || ''), /on CHAR_13 speaking naturally/i);
  assert.doesNotMatch(String(clipByCode.get('2A')?.motion_prompt_en || ''), /while CHAR_09 is/i);
});

test('Final 4 polish fixes: ôm chặt bụng priority, solo angle downgrade (1L), Smart Turn physical-action split (2E), morning sunlight (3A-3E) + outfit warning, 35-70% word caption split, and direct-to-camera sfx_cue none', async () => {
  // 1) Action regex priority: "ôm chặt bụng" -> clutching pregnant belly (KHÔNG khớp holding hands protectively)
  const omChatBung = mapStageDirectionAndEmotionToEnglish('Ôm chặt bụng ngồi gục xuống', 'Đau đớn', { presentCount: 1 });
  assert.match(omChatBung.actionEn, /clutching pregnant belly/i);
  assert.doesNotMatch(omChatBung.actionEn, /holding hands protectively/i);

  // "nắm tay / đỡ lưng / dìu" chỉ khớp khi >= 2 nhân vật
  const soloHold = mapStageDirectionAndEmotionToEnglish('Đưa tay nắm tay run rẩy', 'Lo lắng', { presentCount: 1 });
  assert.doesNotMatch(soloHold.actionEn, /holding hands protectively/i);
  const duoHold = mapStageDirectionAndEmotionToEnglish('Dũng đỡ lưng Hạnh, nắm tay vợ', 'Quyết đoán', { presentCount: 2 });
  assert.match(duoHold.actionEn, /holding hands protectively/i);

  // 4a) wrapCaptionMaxTwoLines: dấu phẩy ở 4/18 từ (~22%) KHÔNG được ngắt lệch 4/14 -> phải chia cân bằng giữa câu
  const unevenSentence = 'Thật ra hôm nay, chúng ta cần đặt sức khỏe và tính mạng của hai mẹ con lên hàng đầu';
  const wrapped = wrapCaptionMaxTwoLines(unevenSentence);
  const [wLine1, wLine2] = wrapped.split('\n');
  assert.ok(wLine1 && wLine2, `Expected 2 lines, got: ${wrapped}`);
  assert.ok(wLine1.split(' ').length >= 6 && wLine2.split(' ').length >= 6, `Expected balanced split, got: ${wrapped}`);

  // 2 + 3 + 4b) End-to-end chain: 1L solo, 2E split on "gạt tay"/"đỡ lưng", Scene 3 morning light + outfit warning + sfx_cue "none"
  const hanh: ChannelCharacter = {
    id: 'c_09',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_09',
    name: 'Hạnh',
    roleVi: 'nữ, 27 tuổi — Con dâu mang bầu',
    visualDnaVi: 'Nữ 27 tuổi, mang bầu 8 tháng',
    visualDnaEn: '27-year-old Vietnamese woman, visibly pregnant',
    defaultOutfitEn: 'light blue maternity dress',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const baTuyet: ChannelCharacter = {
    id: 'c_12',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_12',
    name: 'Bà Tuyết',
    roleVi: 'nữ, 58 tuổi — Mẹ chồng',
    visualDnaVi: 'Nữ 58 tuổi, nét mặt nghiêm nghị',
    visualDnaEn: '58-year-old Vietnamese woman',
    defaultOutfitEn: 'light brown cotton blouse',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const dung: ChannelCharacter = {
    id: 'c_13',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'CHAR_13',
    name: 'Dũng',
    roleVi: 'nam, 30 tuổi — Chồng Hạnh',
    visualDnaVi: 'Nam 30 tuổi, dáng cao',
    visualDnaEn: '30-year-old Vietnamese man',
    defaultOutfitEn: 'slate blue-gray t-shirt',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };
  const nightLoc: ChannelLocation = {
    id: 'loc_night',
    ownerId: 'uid_test',
    channelId: 'chan_test',
    code: 'LOC_01',
    nameVi: 'Phòng khách nhà cấp 4',
    settingDnaVi: 'Phòng khách nông thôn',
    settingDnaEn: 'modest rural Vietnamese living room',
    lightingTimeEn: 'warm dim night tungsten bulb lighting',
    isLocked: true,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z'
  };

  const scriptOut: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_01', scene_heading: 'CẢNH 1 - PHÒNG KHÁCH - ĐÊM', is_direct_to_camera: false },
            { scene_no: 2, location_code: 'LOC_01', scene_heading: 'CẢNH 2 - PHÒNG KHÁCH - ĐÊM', is_direct_to_camera: false },
            { scene_no: 3, location_code: 'LOC_01', scene_heading: 'CẢNH 3 - PHÒNG KHÁCH - SÁNG MÙNG 1', is_direct_to_camera: true }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          // Cảnh 1 chỉ có CHAR_12 ở shot thứ 2 -> nếu bị xoay trúng medium_two_shot vẫn phải hạ về medium_closeup
          { scene_no: 1, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: 'Căng thẳng', stage_direction: 'Đứng một mình giữa phòng.', line_vi: 'Còn sớm mà.' },
          { scene_no: 1, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', emotion_tone: 'Lo lắng', stage_direction: 'Nắm tay run rẩy.', line_vi: 'Chẳng lẽ mình sai thật sao?' },
          // Cảnh 2: 2 dòng liên tiếp cùng speaker CHAR_13 ngắn (< 8s) nhưng dòng 2 có "gạt tay" / "bước tới" -> BẮT BUỘC tách 2 shot riêng
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Quyết đoán', stage_direction: '', line_vi: 'Con đưa vợ đi viện! Mẹ tránh ra!' },
          { scene_no: 2, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Gấp gáp', stage_direction: 'Gạt tay mẹ, bước tới đỡ lưng Hạnh.', line_vi: 'Em cố lên, anh đưa em đi cấp cứu ngay!' },
          { scene_no: 2, speaker_code: 'CHAR_09', speaker_name: 'Hạnh', emotion_tone: 'Đau đớn', stage_direction: 'Ôm chặt bụng.', line_vi: 'Anh ơi nhanh lên!' },
          // Cảnh 3: sáng mùng 1 + direct-to-camera + đổi trang phục
          { scene_no: 3, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Chân thành', stage_direction: 'Đã cởi áo khoác, ánh sáng sớm rọi qua cửa.', line_vi: 'Mọi chuyện đã qua rồi.' },
          { scene_no: 3, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Chân thành', stage_direction: '', line_vi: 'Sức khỏe của mẹ và con là quan trọng nhất.' },
          { scene_no: 3, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Chân thành', stage_direction: '', line_vi: 'Đừng bao giờ vì hủ tục mà đánh đổi người thân.' },
          { scene_no: 3, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Chân thành', stage_direction: '', line_vi: 'Các bạn nghĩ sao về câu chuyện đêm giao thừa này?' },
          { scene_no: 3, speaker_code: 'CHAR_13', speaker_name: 'Dũng', emotion_tone: 'Chân thành', stage_direction: '', line_vi: 'Hãy để lại bình luận chia sẻ bên dưới nhé!' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: scriptOut,
    existingOutputs: [scriptOut],
    characters: [hanh, baTuyet, dung],
    locations: [nightLoc],
    groupingMode: 'smart_turn'
  });

  const imgs = (chain.imageGen.result.platform?.scene_images || []) as Array<Record<string, unknown>>;
  const imgByCode = new Map(imgs.map((i) => [String(i.shot_code), i]));

  // Solo 1B (chỉ có CHAR_12) KHÔNG được dùng medium_two_shot / over_the_shoulder và KHÔNG chứa holding hands protectively
  assert.deepEqual(imgByCode.get('1B')?.characters_present, ['CHAR_12']);
  assert.ok(
    imgByCode.get('1B')?.camera_angle !== 'medium_two_shot' &&
      imgByCode.get('1B')?.camera_angle !== 'over_the_shoulder',
    `Solo shot 1B must not use two-person angle, got ${imgByCode.get('1B')?.camera_angle}`
  );
  assert.doesNotMatch(String(imgByCode.get('1B')?.base_prompt_en || ''), /holding hands protectively/i);

  // Cảnh 2 (2 dòng CHAR_13 ngắn nhưng dòng sau có "gạt tay, bước tới đỡ lưng") phải tách thành 2 shot riêng (2A, 2B)
  const scene2Imgs = imgs.filter((i) => Number(i.scene) === 2);
  assert.equal(scene2Imgs.length, 3, `Expected 3 shots in Scene 2 (2A, 2B, 2C), got ${scene2Imgs.map((x) => x.shot_code).join(', ')}`);
  assert.match(String(scene2Imgs[0].overlay_text_vi || ''), /Mẹ tránh ra/);
  assert.match(String(scene2Imgs[1].overlay_text_vi || ''), /cấp cứu ngay/);

  // 2C (Hạnh "ôm chặt bụng") -> clutching pregnant belly (KHÔNG có holding hands)
  assert.match(String(scene2Imgs[2].base_prompt_en || ''), /clutching pregnant belly/i);
  assert.doesNotMatch(String(scene2Imgs[2].base_prompt_en || ''), /holding hands protectively/i);

  // Cảnh 3 (3A–3E): TẤT CẢ shot phải dùng ánh sáng sáng mùng 1 thay vì đèn đêm
  const scene3Imgs = imgs.filter((i) => Number(i.scene) === 3);
  assert.ok(scene3Imgs.length >= 2);
  for (const s3 of scene3Imgs) {
    assert.match(
      String(s3.base_prompt_en || ''),
      /bright natural morning sunlight streaming through the doorway/i,
      `Expected morning sunlight in ${s3.shot_code}: ${s3.base_prompt_en}`
    );
    assert.doesNotMatch(String(s3.base_prompt_en || ''), /warm dim night tungsten/i);
  }

  // verify_next của 6a nhắc đổi trang phục ("đã cởi áo khoác")
  const verify6a = chain.imageGen.result.verify_next || [];
  assert.ok(
    verify6a.some((msg) => /trang phục|outfit_override_en/i.test(String(msg)) && /3A/.test(String(msg))),
    `Expected outfit-change warning for 3A in verify_next, got: ${JSON.stringify(verify6a)}`
  );

  // 6c: tất cả cut ở Cảnh 3 (is_direct_to_camera: true) đều có sfx_cue: "none" (không gắn "riser")
  const cuts = (chain.videoEdit.result.platform?.timeline_cuts || []) as Array<Record<string, unknown>>;
  const scene3Cuts = cuts.filter((c) => Number(c.scene) === 3);
  assert.ok(scene3Cuts.length >= 2);
  for (const c3 of scene3Cuts) {
    assert.equal(c3.sfx_cue, 'none', `Direct-to-camera cut ${c3.shot_code} must use sfx_cue "none", got ${c3.sfx_cue}`);
  }
});

test('Apps Script batch Vi->En service: CHAR_XX locking, verb-first subject prefix, mini-glossary, single-fetch cache reuse across 6a/6b, and safe fallback', async () => {
  const activeChars: ChannelCharacter[] = [
    {
      id: 'c_13',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_13',
      name: 'Bà Tuyết',
      roleVi: 'nữ, 58 tuổi — Mẹ chồng',
      visualDnaVi: 'Phụ nữ Việt Nam 58 tuổi',
      visualDnaEn: '58-year-old Vietnamese woman',
      defaultOutfitEn: 'dark floral house blouse',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    },
    {
      id: 'c_09',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_09',
      name: 'Hạnh',
      roleVi: 'nữ, 27 tuổi — Con dâu mang bầu',
      visualDnaVi: 'Phụ nữ Việt Nam 27 tuổi',
      visualDnaEn: '27-year-old Vietnamese pregnant woman',
      defaultOutfitEn: 'light blue maternity dress',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    }
  ];

  // 1) Khóa tên nhân vật kèm tiền tố giới tính mạnh ("Bà Tuyết" -> "bà CHAR_13", "Hạnh" -> "bà CHAR_09") & xóa danh xưng EN sau dịch
  const lockedName = preprocessViTextForTranslation({
    textVi: 'Bà Tuyết nhìn Hạnh rồi cầm tờ giấy xem giờ sinh đặt lên bàn trà',
    activeScriptCharacters: activeChars,
    speakerCode: 'CHAR_13',
    isSilent: false
  });
  assert.match(lockedName, /^bà CHAR_13 nhìn bà CHAR_09/);
  assert.doesNotMatch(lockedName, /Tuyết|Hạnh|Mrs\.\s*Snow/i);
  assert.match(lockedName, /folded fortune-telling birth-hour paper note/);
  assert.match(lockedName, /wooden tea table/);

  assert.equal(
    postprocessEnTranslation('Mrs. char_ 13 knocks the phone onto Ms. char-09 and Sir char13 smiles.  '),
    'CHAR_13 knocks the phone onto CHAR_09 and CHAR_13 smiles'
  );

  // 2) Câu khuyết chủ ngữ mở đầu trực tiếp bằng động từ -> tự chèn speakerCode kèm tiền tố giới tính + mini-glossary "nền gạch"
  const verbFirst = preprocessViTextForTranslation({
    textVi: '(gạt điện thoại rơi xuống nền gạch)',
    activeScriptCharacters: activeChars,
    speakerCode: 'CHAR_13',
    isSilent: false
  });
  assert.equal(verbFirst, 'bà CHAR_13 gạt điện thoại rơi xuống ceramic tiled floor');

  const locWithEn: ChannelLocation[] = [
    {
      id: 'loc_en_1',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_01',
      nameVi: 'Phòng khách nông thôn',
      settingDnaVi: 'Phòng khách nhà cấp 4',
      settingDnaEn: 'modest rural Vietnamese living room',
      lightingTimeEn: 'warm tungsten bulb lighting',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    }
  ];

  const scriptGas: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [{ scene_no: 1, location_code: 'LOC_01', is_direct_to_camera: false }]
        }
      },
      platform: {
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_13',
            speaker_name: 'Bà Tuyết',
            emotion_tone: 'Tức giận',
            stage_direction: 'gạt điện thoại rơi xuống nền gạch',
            line_vi: 'Không gọi cho ai hết!'
          },
          {
            scene_no: 1,
            speaker_code: 'SILENT',
            speaker_name: 'Hành động',
            emotion_tone: 'Căng thẳng',
            stage_direction: 'Bà Tuyết và Hạnh lặng người bên bàn trà',
            line_vi: ''
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const originalFetch = globalThis.fetch;
  try {
    // 3) Chạy 6a rồi 6b cùng tập -> chỉ gọi fetch ĐÚNG 1 LẦN nhờ cache
    clearTranslateOfflineCache();
    setTranslateEnvForTest({ url: 'https://mock.gas.local/exec', secret: 'test_sec' });

    let fetchCalls = 0;
    let lastHeaders: Record<string, string> = {};
    let lastRedirect = '';
    let lastBody: { secret?: string; source?: string; target?: string; texts?: string[] } = {};

    globalThis.fetch = (async (_url, init) => {
      fetchCalls += 1;
      lastHeaders = (init?.headers as Record<string, string>) || {};
      lastRedirect = String(init?.redirect || '');
      lastBody = JSON.parse(String(init?.body || '{}'));
      const translated = (lastBody.texts || []).map((t) => {
        if (t.includes('gạt điện thoại')) return 'char_ 13 sweeps the phone onto the ceramic tiled floor.';
        return 'CHAR_13 and CHAR_09 stand frozen beside the wooden tea table.';
      });
      return new Response(JSON.stringify({ ok: true, translated }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }) as typeof fetch;

    const chainOk = await generateOfflineProductionChain({
      item: SAMPLE_ITEM,
      ownerId: 'uid_test',
      channelId: 'chan_test',
      platformId: 'tiktok',
      scriptOutput: scriptGas,
      existingOutputs: [scriptGas],
      characters: activeChars,
      locations: locWithEn,
      groupingMode: 'one_line_per_shot'
    });

    assert.equal(fetchCalls, 1, 'Expected 6a + 6b to call fetch exactly 1 time via cache');
    assert.equal(lastHeaders['Content-Type'], 'text/plain;charset=utf-8');
    assert.equal(lastRedirect, 'follow');
    assert.equal(lastBody.secret, 'test_sec');
    assert.equal(lastBody.source, 'vi');
    assert.equal(lastBody.target, 'en');

    const imgMeta = chainOk.imageGen.result.core?.offline_generated_meta as OfflineGeneratedMeta;
    const vidMeta = chainOk.videoGen.result.core?.offline_generated_meta as OfflineGeneratedMeta;
    assert.equal(imgMeta.needsEnPolish, 0);
    assert.equal(vidMeta.needsEnPolish, 0);
    assert.equal(imgMeta.translationEngine, 'apps_script');
    assert.equal(vidMeta.translationEngine, 'apps_script');
    assert.ok((chainOk.imageGen.result.assumptions || []).some((a) => a.includes('Apps Script')));
    assert.ok((chainOk.videoGen.result.assumptions || []).some((a) => a.includes('Apps Script')));

    const imgsOk = chainOk.imageGen.result.platform?.scene_images as Array<Record<string, unknown>>;
    assert.equal(imgsOk[0].spatial_blocking, 'Ref (VI): gạt điện thoại rơi xuống nền gạch');
    assert.match(String(imgsOk[0].base_prompt_en), /CHAR_13 sweeps the phone onto the ceramic tiled floor/);

    const clipsOk = chainOk.videoGen.result.platform?.scene_clips as Array<Record<string, unknown>>;
    // Shot có thoại 1A không bị lặp "on CHAR_13 ..., CHAR_13 sweeps..."
    assert.match(String(clipsOk[0].motion_prompt_en), /on CHAR_13 speaking naturally.*, sweeps the phone onto the ceramic tiled floor/);
    assert.doesNotMatch(String(clipsOk[0].motion_prompt_en), /,\s*CHAR_13 sweeps/);
    // Shot SILENT 1B nêu rõ mã CHAR_13 và CHAR_09 ở đầu mệnh đề hành động
    assert.match(String(clipsOk[1].motion_prompt_en), /CHAR_13 and CHAR_09 stand frozen/);

    // 4a) Lỗi mạng -> KHÔNG throw, fallback từ điển, sinh đủ 100% shot
    clearTranslateOfflineCache();
    globalThis.fetch = (async () => {
      throw new Error('Network disconnected');
    }) as typeof fetch;

    const chainNetErr = await generateOfflineProductionChain({
      item: SAMPLE_ITEM,
      ownerId: 'uid_test',
      channelId: 'chan_test',
      platformId: 'tiktok',
      scriptOutput: scriptGas,
      existingOutputs: [scriptGas],
      characters: activeChars,
      locations: locWithEn,
      groupingMode: 'one_line_per_shot'
    });
    assert.equal((chainNetErr.imageGen.result.platform?.scene_images as unknown[]).length, 2);
    assert.equal((chainNetErr.videoGen.result.platform?.scene_clips as unknown[]).length, 2);
    assert.equal(
      (chainNetErr.imageGen.result.core?.offline_generated_meta as OfflineGeneratedMeta).translationEngine,
      'dictionary_fallback'
    );
    assert.ok((chainNetErr.imageGen.result.assumptions || []).some((a) => a.includes('Fallback từ điển offline')));

    // 4b) Thiếu VITE_TRANSLATE_GAS_URL -> KHÔNG gọi fetch, KHÔNG throw, fallback sạch
    clearTranslateOfflineCache();
    setTranslateEnvForTest({ url: '', secret: '' });
    let emptyUrlFetchCount = 0;
    globalThis.fetch = (async () => {
      emptyUrlFetchCount += 1;
      throw new Error('Should not be called');
    }) as typeof fetch;

    const chainNoUrl = await generateOfflineProductionChain({
      item: SAMPLE_ITEM,
      ownerId: 'uid_test',
      channelId: 'chan_test',
      platformId: 'tiktok',
      scriptOutput: scriptGas,
      existingOutputs: [scriptGas],
      characters: activeChars,
      locations: locWithEn,
      groupingMode: 'one_line_per_shot'
    });
    assert.equal(emptyUrlFetchCount, 0);
    assert.equal((chainNoUrl.imageGen.result.platform?.scene_images as unknown[]).length, 2);
    assert.equal((chainNoUrl.videoGen.result.platform?.scene_clips as unknown[]).length, 2);
    assert.ok((chainNoUrl.videoGen.result.assumptions || []).some((a) => a.includes('Fallback từ điển offline')));
  } finally {
    globalThis.fetch = originalFetch;
    setTranslateEnvForTest(null);
    clearTranslateOfflineCache();
  }
});

test('GAS polish fixes: physical-only LOC_XX extraction, gendered pronouns (her/his) without honorific leak, batch emotion_tone (needsEnPolish=0), and removed-jacket outfit omission', async () => {
  // 1) extractPhysicalLocationDescriptionVi chỉ giữ Địa điểm & Không gian, bỏ Thời gian/Ánh sáng/Không khí/Cảnh 1 & 2/Cảnh 3
  const multiSceneEvidence = `Cảnh 1 & 2:
- Địa điểm: Phòng khách nhà cấp 4 nông thôn
- Không gian: Tường sơn trắng ngà, nền gạch men vân sáng, bàn trà gỗ mặt kính
- Thời gian: Đêm giao thừa, hơn 23 giờ
- Ánh sáng: Đèn LED trắng ấm trên trần, ngoài cửa tối
- Không khí: Ngột ngạt, căng thẳng
Cảnh 3:
- Địa điểm: Phòng khách nhà cấp 4 nông thôn
- Thời gian: Sáng mùng 1 Tết
- Ánh sáng: Nắng sớm tự nhiên qua cửa chính
- Không khí: Ấm áp, nhẹ nhõm`;

  const filteredVi = extractPhysicalLocationDescriptionVi(multiSceneEvidence);
  assert.equal(
    filteredVi,
    'Phòng khách nhà cấp 4 nông thôn. Tường sơn trắng ngà, nền gạch men vân sáng, bàn trà gỗ mặt kính'
  );
  assert.doesNotMatch(filteredVi, /Thời\s*gian|Ánh\s*sáng|Không\s*khí|Cảnh\s*1|Cảnh\s*3|23\s*giờ|Nắng\s*sớm/i);

  // 2) Tiền tố giới tính đúng cho CHAR_12 (Hạnh, nữ 27t -> cô), CHAR_13 (Bà Tuyết, nữ 58t -> bà), CHAR_14 (Dũng, nam 30t -> anh)
  const chars: ChannelCharacter[] = [
    {
      id: 'c_12',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_12',
      name: 'Hạnh',
      roleVi: 'nữ, 27 tuổi — Con dâu mang thai',
      visualDnaVi: 'Phụ nữ Việt Nam 27 tuổi',
      visualDnaEn: '27-year-old Vietnamese pregnant woman',
      defaultOutfitEn: 'light blue maternity dress',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    },
    {
      id: 'c_13',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_13',
      name: 'Bà Tuyết',
      roleVi: 'nữ, 58 tuổi — Mẹ chồng',
      visualDnaVi: 'Phụ nữ Việt Nam 58 tuổi',
      visualDnaEn: '58-year-old Vietnamese woman',
      defaultOutfitEn: 'dark floral house blouse',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    },
    {
      id: 'c_14',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_14',
      name: 'Dũng',
      roleVi: 'nam, 30 tuổi — Chồng Hạnh',
      visualDnaVi: 'Đàn ông Việt Nam 30 tuổi',
      visualDnaEn: '30-year-old Vietnamese man',
      defaultOutfitEn: 'navy windbreaker jacket over gray t-shirt',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    }
  ];

  const preFemalePair = preprocessViTextForTranslation({
    textVi: 'Bà Tuyết trừng mắt nhìn Hạnh',
    activeScriptCharacters: chars,
    speakerCode: 'CHAR_13',
    isSilent: false
  });
  assert.equal(preFemalePair, 'bà CHAR_13 trừng mắt nhìn bà CHAR_12');

  const preMale = preprocessViTextForTranslation({
    textVi: 'Dũng kéo tay vợ mình',
    activeScriptCharacters: chars,
    speakerCode: 'CHAR_14',
    isSilent: false
  });
  assert.equal(preMale, 'ông CHAR_14 kéo tay vợ mình');

  // Hậu xử lý đại từ theo giới tính cho từng vế câu CHAR_XX
  const gMap = buildGenderMapFromCharacters(chars);
  assert.equal(
    repairPronounsByCharGender('CHAR_14 rushed in, still wearing her windbreaker', gMap),
    'CHAR_14 rushed in, still wearing his windbreaker'
  );
  assert.equal(
    repairPronounsByCharGender('CHAR_14 helped her wife', gMap),
    'CHAR_14 helped his wife'
  );
  assert.equal(
    repairPronounsByCharGender('CHAR_14 checked herself. CHAR_12 clutched his belly and stared at he.', gMap),
    'CHAR_14 checked himself. CHAR_12 clutched her belly and stared at she.'
  );
  assert.equal(
    repairPronounsByCharGender('CHAR_16 pushes the bowl back towards her', new Map([['CHAR_16', 'male']])),
    'CHAR_16 pushes the bowl back towards her'
  );

  // sanitizeToneEn làm sạch từ nối lặp đầu câu
  assert.equal(sanitizeToneEn('a murmur of reverence'), 'murmur of reverence');
  assert.equal(sanitizeToneEn('to nag, to blame'), 'nag, to blame');
  assert.equal(sanitizeToneEn('in a murmur of reverence.'), 'murmur of reverence');
  assert.equal(sanitizeToneEn('in excruciating pain'), 'excruciating pain');

  const postFemale = postprocessEnTranslation('Mrs. CHAR_13 glares at Ms. CHAR_12 and shakes her head.');
  assert.equal(postFemale, 'CHAR_13 glares at CHAR_12 and shakes her head');
  assert.doesNotMatch(postFemale, /Mrs\.\s*CHAR_13|Ms\.\s*CHAR_12/);

  const postMale = postprocessEnTranslation('Mr. CHAR_14 pulls his wife toward the door.');
  assert.equal(postMale, 'CHAR_14 pulls his wife toward the door');
  assert.doesNotMatch(postMale, /Mr\.\s*CHAR_14/);

  // 3) End-to-end 6a + 6b: LOC_03 lọc evidence, emotion_tone chưa khớp từ điển dịch cùng batch -> needsEnPolish === 0, và Cảnh 3 cởi áo khoác không xung đột wearing jacket
  const locEmptyEnEvidence: ChannelLocation[] = [
    {
      id: 'loc_03',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_03',
      nameVi: 'Phòng khách nhà cấp 4',
      settingDnaVi: multiSceneEvidence,
      settingDnaEn: '',
      isLocked: false,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z'
    }
  ];

  const scriptOut: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_03', scene_heading: 'CẢNH 1 - ĐÊM GIAO THỪA', is_direct_to_camera: false },
            { scene_no: 3, location_code: 'LOC_03', scene_heading: 'CẢNH 3 - SÁNG MÙNG 1', is_direct_to_camera: true }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_13',
            speaker_name: 'Bà Tuyết',
            emotion_tone: 'Cung kính và sắc lạnh', // chưa có trong EMOTION_DICTIONARY_VI
            stage_direction: 'Bà Tuyết quay mặt đi giấu nỗi sợ.',
            line_vi: 'Cấm bước ra khỏi cửa.'
          },
          {
            scene_no: 1,
            speaker_code: 'CHAR_14',
            speaker_name: 'Dũng',
            emotion_tone: 'Cứng rắn và uy nghiêm', // chưa có trong EMOTION_DICTIONARY_VI
            stage_direction: 'Dũng ôm chặt vai vợ mình.',
            line_vi: 'Con đưa vợ đi ngay!'
          },
          {
            scene_no: 3,
            speaker_code: 'CHAR_14',
            speaker_name: 'Dũng',
            emotion_tone: 'Điềm đạm và sâu lắng', // chưa có trong EMOTION_DICTIONARY
            stage_direction: 'Dũng đã cởi áo khoác gió, mặc áo thun xám nhạt.',
            line_vi: 'Cả nhà đã bình an rồi.'
          },
          {
            scene_no: 3,
            speaker_code: 'CHAR_14',
            speaker_name: 'Dũng',
            emotion_tone: 'Điềm đạm và sâu lắng',
            stage_direction: '',
            line_vi: 'Cảm ơn mọi người đã xem.'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const originalFetch = globalThis.fetch;
  try {
    clearTranslateOfflineCache();
    setTranslateEnvForTest({ url: 'https://mock.gas.local/exec', secret: 'sec' });
    let fetchCount = 0;
    let sentTexts: string[] = [];

    globalThis.fetch = (async (_url, init) => {
      fetchCount += 1;
      const body = JSON.parse(String(init?.body || '{}')) as { texts?: string[] };
      sentTexts = body.texts || [];
      const translated = sentTexts.map((t) => {
        if (t.includes('Phòng khách') && t.includes('single-story rural house')) {
          return 'Rural single-story house living room. Ivory painted walls, bright ceramic tile floor, glass-top wooden tea table.';
        }
        if (t.includes('bà CHAR_13')) return 'Mrs. CHAR_13 turns her face away hiding her fear.';
        if (t.includes('ông CHAR_14') && t.includes('cởi áo khoác gió')) {
          return 'Mr. CHAR_14 has taken off her windbreaker jacket, wearing a light gray t-shirt.';
        }
        if (t.includes('ông CHAR_14')) return 'Mr. CHAR_14 holds her wife tightly.';
        if (t.includes('Cung kính')) return 'a murmur of reverence, cold and commanding.';
        if (t.includes('Cứng rắn')) return 'in a decisive and commanding tone.';
        if (t.includes('Điềm đạm')) return 'to compose, to reflect.';
        return t;
      });
      return new Response(JSON.stringify({ ok: true, translated }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }) as typeof fetch;

    const chain = await generateOfflineProductionChain({
      item: SAMPLE_ITEM,
      ownerId: 'uid_test',
      channelId: 'chan_test',
      platformId: 'tiktok',
      scriptOutput: scriptOut,
      existingOutputs: [scriptOut],
      characters: chars,
      locations: locEmptyEnEvidence,
      groupingMode: 'one_line_per_shot'
    });

    assert.equal(fetchCount, 1, 'Expected single batched fetch including dirs, unmatched emotions, and LOC_03');
    // Payload LOC_03 gửi đi không chứa Thời gian/Ánh sáng/Không khí/Cảnh 1/Cảnh 3
    const sentLoc = sentTexts.find((t) => t.includes('Phòng khách') && t.includes('single-story rural house')) || '';
    assert.ok(sentLoc.length > 0);
    assert.doesNotMatch(sentLoc, /Thời\s*gian|Ánh\s*sáng|Không\s*khí|Cảnh\s*1|Cảnh\s*3/i);

    const sceneBible = (chain.imageGen.result.core?.scene_bible || []) as Array<Record<string, unknown>>;
    const loc03Setting = String(sceneBible[0]?.setting_dna_en || '');
    assert.doesNotMatch(loc03Setting, /\b(?:Time:|Lighting:|Atmosphere:|Scene\s*1|Scene\s*3)/i);

    const imgMeta = chain.imageGen.result.core?.offline_generated_meta as OfflineGeneratedMeta;
    const vidMeta = chain.videoGen.result.core?.offline_generated_meta as OfflineGeneratedMeta;
    assert.equal(imgMeta.needsEnPolish, 0);
    assert.equal(vidMeta.needsEnPolish, 0);

    const imgs = (chain.imageGen.result.platform?.scene_images || []) as Array<Record<string, unknown>>;
    // Shot 1A & 1B giữ đúng her / his (đã sửa cả lỗi giả lập GAS dịch CHAR_14 thành "her wife" -> "his wife") và sạch danh xưng Mrs. / Mr.
    assert.match(String(imgs[0].base_prompt_en), /CHAR_13 turns her face away hiding her fear/);
    assert.match(String(imgs[0].base_prompt_en), /murmur of reverence, cold and commanding/);
    assert.doesNotMatch(String(imgs[0].base_prompt_en), /Mrs\.\s*CHAR_13|natural restrained emotion/i);

    assert.match(String(imgs[1].base_prompt_en), /CHAR_14 holds his wife tightly/);
    assert.match(String(imgs[1].base_prompt_en), /decisive and commanding/);
    assert.doesNotMatch(String(imgs[1].base_prompt_en), /Mr\.\s*CHAR_14|natural restrained emotion/i);

    // Cảnh 3 (3A và 3B) bỏ default_outfit_en ("navy windbreaker jacket") và sửa "her windbreaker" -> "his windbreaker"
    const s3A = String(imgs[2].base_prompt_en);
    const s3B = String(imgs[3].base_prompt_en);
    assert.doesNotMatch(s3A, /wearing navy windbreaker jacket/i);
    assert.match(s3A, /taken off his windbreaker jacket/i);
    assert.doesNotMatch(s3B, /wearing navy windbreaker jacket/i);

    // 6b dùng khung "speaking naturally (<tone>, <accent>)" không lặp "in a a " hay "in a in "
    const clips = (chain.videoGen.result.platform?.scene_clips || []) as Array<Record<string, unknown>>;
    for (const clip of clips) {
      const mp = String(clip.motion_prompt_en || '');
      assert.doesNotMatch(mp, /\bin a a\b|\bin a in\b|\bin a to\b/i, `Bad tone prefix in ${clip.shot_code}: ${mp}`);
    }
    assert.equal(clips[0].delivery_tone_en, 'murmur of reverence, cold and commanding');
    assert.match(String(clips[0].motion_prompt_en), /on CHAR_13 speaking naturally \(murmur of reverence, cold and commanding, Northern Vietnamese accent\)/i);
    assert.equal(clips[1].delivery_tone_en, 'decisive and commanding');
    assert.match(String(clips[1].motion_prompt_en), /on CHAR_14 speaking naturally \(decisive and commanding, Northern Vietnamese accent\), holds his wife tightly/i);
    assert.doesNotMatch(String(clips[1].motion_prompt_en), /Mr\.\s*CHAR_14/i);
    assert.equal(clips[2].delivery_tone_en, 'compose, to reflect');
  } finally {
    globalThis.fetch = originalFetch;
    setTranslateEnvForTest(null);
    clearTranslateOfflineCache();
  }
});

test('Pha 2: CACHE_SCHEMA_VERSION v2_pronoun_fix, clearTranslateOfflineCache sweeps legacy v1/v2 keys, and normalizePronounsByCast fixes fresh + cache-hit outputs', async () => {
  assert.equal(CACHE_SCHEMA_VERSION, 'v2_pronoun_fix');

  // Mock localStorage & window to verify legacy key cleanup + window.__clearTranslateCache
  const store = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, v);
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    }
  };
  const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  const origWindow = (globalThis as { window?: unknown }).window;
  const mockWindow = {} as Record<string, unknown>;
  (globalThis as { localStorage?: unknown }).localStorage = mockLocalStorage;
  (globalThis as { window?: unknown }).window = mockWindow;

  try {
    store.set('channelstudio_vi_en_tr_v1:old_key', 'legacy');
    store.set('channelstudio_vi_en_tr_v2_pronoun_fix:new_key', 'current');
    store.set('unrelated_app_key', 'keep_me');

    clearTranslateOfflineCache();
    assert.equal(store.has('channelstudio_vi_en_tr_v1:old_key'), false);
    assert.equal(store.has('channelstudio_vi_en_tr_v2_pronoun_fix:new_key'), false);
    assert.equal(store.has('unrelated_app_key'), true);

    const castSheet = [
      { code: 'CHAR_12', role_vi: 'Mẹ chồng (nữ, 60 tuổi)', name: 'Bà Lan' },
      { code: 'CHAR_13', role_vi: 'Bà ngoại (nữ, 58 tuổi)', name: 'Bà Tuyết' },
      { code: 'CHAR_14', role_vi: 'Người chồng (nam, 30 tuổi)', name: 'Dũng' },
      { code: 'CHAR_15', role_vi: 'Người vợ (nữ, 28 tuổi)', name: 'Mai' },
      { code: 'CHAR_16', role_vi: 'Anh chồng (nam, 34 tuổi)', name: 'Phong' }
    ];

    // Male CHAR_14 possessive & wife invariants
    assert.equal(
      normalizePronounsByCast('CHAR_14 wearing her windbreaker', ['CHAR_14'], castSheet, 'CHAR_14'),
      'CHAR_14 wearing his windbreaker'
    );
    assert.equal(
      normalizePronounsByCast("CHAR_14 held her wife's hand tightly with her other hand", ['CHAR_14', 'CHAR_15'], castSheet, 'CHAR_14'),
      "CHAR_14 held his wife's hand tightly with his other hand"
    );
    assert.equal(
      normalizePronounsByCast('CHAR_14 helped her wife stand up', ['CHAR_14', 'CHAR_15'], castSheet, 'CHAR_14'),
      'CHAR_14 helped his wife stand up'
    );
    assert.equal(
      normalizePronounsByCast('CHAR_14 has taken off her windbreaker', ['CHAR_14'], castSheet, 'CHAR_14'),
      'CHAR_14 has taken off his windbreaker'
    );
    assert.equal(
      normalizePronounsByCast('CHAR_16 slammed her hand on the table, gritting her teeth', ['CHAR_16'], castSheet, 'CHAR_16'),
      'CHAR_16 slammed his hand on the table, gritting his teeth'
    );

    // Female characters keep "her"
    for (const fCode of ['CHAR_12', 'CHAR_13', 'CHAR_15']) {
      assert.equal(
        normalizePronounsByCast(`${fCode} lowered her head and wiped her tears`, [fCode], castSheet, fCode),
        `${fCode} lowered her head and wiped her tears`
      );
    }

    // Self-target repeated code & inverted leading subject pronoun
    assert.equal(
      normalizePronounsByCast('CHAR_15 mocked CHAR_15', ['CHAR_15'], castSheet, 'CHAR_15'),
      'CHAR_15 mocked herself'
    );
    assert.equal(
      normalizePronounsByCast('she mocked CHAR_15 across the table', ['CHAR_16', 'CHAR_15'], castSheet, 'CHAR_16'),
      'he mocked CHAR_15 across the table'
    );

    // Verify normalization runs on BOTH fresh fetch AND cache hit in generateOfflineProductionChain
    const chars: ChannelCharacter[] = [
      {
        id: 'c14',
        ownerId: 'uid_test',
        channelId: 'chan_test',
        code: 'CHAR_14',
        name: 'Dũng',
        roleVi: 'Người chồng (nam, 30 tuổi)',
        visualDnaVi: 'Nam 30 tuổi',
        visualDnaEn: '30-year-old Vietnamese man',
        defaultOutfitEn: 'navy windbreaker jacket',
        voiceAccentVi: 'Giọng miền Bắc',
        isLocked: true,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
        schemaVersion: 1
      },
      {
        id: 'c15',
        ownerId: 'uid_test',
        channelId: 'chan_test',
        code: 'CHAR_15',
        name: 'Mai',
        roleVi: 'Người vợ (nữ, 28 tuổi)',
        visualDnaVi: 'Nữ 28 tuổi',
        visualDnaEn: '28-year-old Vietnamese woman',
        defaultOutfitEn: 'dusty-pink blouse',
        voiceAccentVi: 'Giọng miền Bắc',
        isLocked: true,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
        schemaVersion: 1
      }
    ];
    const locs: ChannelLocation[] = [
      {
        id: 'l4',
        ownerId: 'uid_test',
        channelId: 'chan_test',
        code: 'LOC_04',
        nameVi: 'Phòng ăn',
        settingDnaVi: 'Phòng ăn gia đình',
        settingDnaEn: 'Vietnamese home dining room',
        lightingTimeEn: 'Soft midday daylight',
        keyPropsEn: 'dining table',
        colorPaletteEn: 'warm ivory',
        isLocked: true,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
        schemaVersion: 1
      }
    ];
    const scriptOut: AgentOutput = {
      ...SAMPLE_SCRIPT_OUTPUT,
      id: 'script_p2_cache',
      result: {
        core: {
          raw_convert_meta: {
            sceneLocations: [{ scene_no: 1, location_code: 'LOC_04', scene_heading: 'CẢNH 1 - TRƯA', is_direct_to_camera: false }]
          }
        },
        platform: {
          dialogue_lines: [
            {
              scene_no: 1,
              speaker_code: 'CHAR_14',
              speaker_name: 'Dũng',
              emotion_tone: 'quyết đoán',
              stage_direction: 'Dũng nắm chặt tay vợ bằng tay kia.',
              line_vi: 'Mình ra ở riêng.'
            },
            {
              scene_no: 1,
              speaker_code: 'CHAR_15',
              speaker_name: 'Mai',
              emotion_tone: 'buồn bã',
              stage_direction: 'Mai cúi mặt xuống mâm cơm.',
              line_vi: 'Em nghe anh.'
            }
          ]
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    };

    const origFetch = globalThis.fetch;
    try {
      setTranslateEnvForTest({ url: 'https://mock.gas.local/exec', secret: 'sec' });
      let fetchCalls = 0;
      globalThis.fetch = (async (_url, init) => {
        fetchCalls += 1;
        const body = JSON.parse(String(init?.body || '{}')) as { texts?: string[] };
        const translated = (body.texts || []).map((t) => {
          if (t.includes('CHAR_14')) return "CHAR_14 held her wife's hand tightly with her other hand.";
          if (t.includes('CHAR_15')) return 'CHAR_15 lowered her head over the meal tray.';
          return t;
        });
        return new Response(JSON.stringify({ ok: true, translated }), { status: 200 });
      }) as typeof fetch;

      // Run 1: fresh translation
      const chain1 = await generateOfflineProductionChain({
        item: SAMPLE_ITEM,
        ownerId: 'uid_test',
        channelId: 'chan_test',
        platformId: 'tiktok',
        scriptOutput: scriptOut,
        existingOutputs: [scriptOut],
        characters: chars,
        locations: locs,
        groupingMode: 'one_line_per_shot'
      });
      assert.equal(fetchCalls, 1);

      // Run 2: cache hit (no new fetch)
      const chain2 = await generateOfflineProductionChain({
        item: SAMPLE_ITEM,
        ownerId: 'uid_test',
        channelId: 'chan_test',
        platformId: 'tiktok',
        scriptOutput: scriptOut,
        existingOutputs: [scriptOut],
        characters: chars,
        locations: locs,
        groupingMode: 'one_line_per_shot'
      });
      assert.equal(fetchCalls, 1, 'Second run should reuse cache without re-fetching');

      for (const chain of [chain1, chain2]) {
        const imgs = (chain.imageGen.result.platform?.scene_images || []) as Array<Record<string, unknown>>;
        const clips = (chain.videoGen.result.platform?.scene_clips || []) as Array<Record<string, unknown>>;
        assert.match(String(imgs[0].base_prompt_en), /held his wife's hand tightly with his other hand/i);
        assert.doesNotMatch(String(imgs[0].base_prompt_en), /her wife|her other hand/i);
        assert.match(String(clips[0].motion_prompt_en), /held his wife's hand tightly with his other hand/i);
        assert.doesNotMatch(String(clips[0].motion_prompt_en), /her wife|her other hand/i);
        assert.match(String(imgs[1].base_prompt_en), /lowered her head/i);
      }
    } finally {
      globalThis.fetch = origFetch;
      setTranslateEnvForTest(null);
      clearTranslateOfflineCache();
    }
  } finally {
    (globalThis as { localStorage?: unknown }).localStorage = origLocalStorage;
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

test('Pha 2: EMOTION_DICTIONARY_VI diacritics, TV-behind-subject spatial orientation, Master Anchor clustering, framing validator, cover two-shot, and compound caption wrap', async () => {
  // 1. Diacritic-preserving EMOTION_DICTIONARY_VI (thương != thường, buồn != buông)
  assert.equal(mapStageDirectionAndEmotionToEnglish('', 'coi thường').emotionEn, 'mocking and dismissive');
  assert.equal(mapStageDirectionAndEmotionToEnglish('', 'buông bỏ').emotionEn, 'stern and firm');
  assert.equal(mapStageDirectionAndEmotionToEnglish('', 'quát lớn').emotionEn, 'angry and confrontational');
  assert.equal(mapStageDirectionAndEmotionToEnglish('', 'thương con').emotionEn, 'sorrowful and heartfelt');
  assert.equal(mapStageDirectionAndEmotionToEnglish('', 'buồn bã').emotionEn, 'sorrowful and heartfelt');

  // 2. TV-behind-subject spatial orientation in preprocessing
  const tvPrep = preprocessViTextForTranslation({
    textVi: 'Phong ngồi đầu bàn phía tivi, tivi sáng phía sau.',
    speakerCode: 'CHAR_16',
    activeScriptCharacters: [
      {
        id: 'c16',
        ownerId: 'u',
        channelId: 'c',
        code: 'CHAR_16',
        name: 'Phong',
        roleVi: 'anh trai (nam)',
        visualDnaVi: 'nam 34 tuổi',
        visualDnaEn: '34-year-old Vietnamese man',
        defaultOutfitEn: 'white tank top',
        voiceAccentVi: 'Giọng miền Bắc',
        isLocked: true,
        createdAt: '',
        updatedAt: '',
        schemaVersion: 1
      }
    ]
  });
  assert.match(tvPrep, /directly behind him in the background/i);
  assert.doesNotMatch(tvPrep, /facing the television/i);

  // 3. Framing validator (3G, pure spoken insert_detail, 3F, 4C, solo downgrade)
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'insert_detail',
      isSilent: false,
      stageDirectionVi: 'Mai đặt đũa xuống mâm cơm, tay run nhẹ.',
      presentCount: 1,
      sceneParticipantCount: 3
    }),
    'medium_shot'
  );
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'insert_detail',
      isSilent: false,
      stageDirectionVi: 'Mai nhìn thẳng.',
      presentCount: 1,
      sceneParticipantCount: 2
    }),
    'medium_closeup'
  );
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'closeup_reaction',
      isSilent: true,
      stageDirectionVi: 'Mai cầm túi xách đứng dậy bước đi.',
      presentCount: 1,
      sceneParticipantCount: 3
    }),
    'medium_shot'
  );
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'medium_two_shot',
      isSilent: false,
      stageDirectionVi: 'Tuấn mở cửa chính bước ra ngoài.',
      presentCount: 2,
      sceneParticipantCount: 3
    }),
    'medium_wide'
  );
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'medium_two_shot',
      isSilent: false,
      stageDirectionVi: '',
      presentCount: 1,
      sceneParticipantCount: 2
    }),
    'medium_closeup'
  );

  // 4. Master Anchor clustering across Scenes 1–4 sharing (LOC_04, 'Trưa') and new anchor at Scene 5 (LOC_05)
  const chars: ChannelCharacter[] = [
    {
      id: 'c15',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_15',
      name: 'Mai',
      roleVi: 'Vợ (nữ, 28 tuổi)',
      visualDnaVi: 'Nữ 28 tuổi',
      visualDnaEn: '28-year-old Vietnamese woman',
      defaultOutfitEn: 'dusty-pink blouse',
      voiceAccentVi: 'Giọng miền Bắc',
      isLocked: true,
      createdAt: '',
      updatedAt: '',
      schemaVersion: 1
    },
    {
      id: 'c16',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_16',
      name: 'Phong',
      roleVi: 'Anh chồng (nam, 34 tuổi)',
      visualDnaVi: 'Nam 34 tuổi',
      visualDnaEn: '34-year-old Vietnamese man',
      defaultOutfitEn: 'white tank top',
      voiceAccentVi: 'Giọng miền Bắc',
      isLocked: true,
      createdAt: '',
      updatedAt: '',
      schemaVersion: 1
    },
    {
      id: 'c17',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_17',
      name: 'Tuấn',
      roleVi: 'Chồng (nam, 30 tuổi)',
      visualDnaVi: 'Nam 30 tuổi',
      visualDnaEn: '30-year-old Vietnamese man',
      defaultOutfitEn: 'navy-blue t-shirt',
      voiceAccentVi: 'Giọng miền Bắc',
      isLocked: true,
      createdAt: '',
      updatedAt: '',
      schemaVersion: 1
    }
  ];
  const locs: ChannelLocation[] = [
    {
      id: 'l4',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_04',
      nameVi: 'Phòng khách kiêm bàn ăn',
      settingDnaVi: 'Phòng khách kiêm bàn ăn',
      settingDnaEn: 'Vietnamese living and dining room',
      lightingTimeEn: 'Soft midday daylight',
      keyPropsEn: 'marble dining table',
      colorPaletteEn: 'warm ivory',
      isLocked: true,
      createdAt: '',
      updatedAt: '',
      schemaVersion: 1
    },
    {
      id: 'l5',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_05',
      nameVi: 'Hiên trước',
      settingDnaVi: 'Hiên trước cửa chính',
      settingDnaEn: 'Vietnamese front porch',
      lightingTimeEn: 'Soft outdoor daylight',
      keyPropsEn: 'wooden main door',
      colorPaletteEn: 'warm plaster',
      isLocked: true,
      createdAt: '',
      updatedAt: '',
      schemaVersion: 1
    }
  ];
  const multiSceneScript: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'script_p2_anchor',
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_04', scene_heading: 'CẢNH 1 - TRƯA', is_direct_to_camera: false },
            { scene_no: 2, location_code: 'LOC_04', scene_heading: 'CẢNH 2 - TRƯA', is_direct_to_camera: false },
            { scene_no: 3, location_code: 'LOC_04', scene_heading: 'CẢNH 3 - TRƯA', is_direct_to_camera: false },
            { scene_no: 4, location_code: 'LOC_04', scene_heading: 'CẢNH 4 - TRƯA', is_direct_to_camera: false },
            { scene_no: 5, location_code: 'LOC_05', scene_heading: 'CẢNH 5 - TRƯA', is_direct_to_camera: false }
          ]
        }
      },
      platform: {
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'coi thường', stage_direction: 'Phong chỉ tay về phía bếp.', line_vi: 'Đàn bà xuống bếp ăn.' },
          { scene_no: 2, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'bình tĩnh', stage_direction: 'Mai đứng yên.', line_vi: 'Em cũng là người trong nhà.' },
          { scene_no: 3, speaker_code: 'CHAR_17', speaker_name: 'Tuấn', emotion_tone: 'buông bỏ', stage_direction: 'Tuấn nhìn Phong.', line_vi: 'Mình dọn ra ở riêng đi.' },
          { scene_no: 4, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'quát lớn', stage_direction: 'Phong đập bàn.', line_vi: 'Đi luôn đi!' },
          { scene_no: 5, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'nhẹ nhàng', stage_direction: 'Mai nắm tay Tuấn.', line_vi: 'Mình đi thôi anh.' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const turns = buildOfflineTurnsFromScript({
    scriptResult: multiSceneScript.result,
    characters: chars,
    locations: locs,
    groupingMode: 'one_line_per_shot'
  });
  const byCode = new Map(turns.map((t) => [t.shotCode, t]));
  assert.equal(byCode.get('1A')?.isSceneAnchor, true);
  assert.equal(byCode.get('1A')?.cameraAngle, 'establishing_wide');
  for (const code of ['2A', '3A', '4A']) {
    assert.equal(byCode.get(code)?.isSceneAnchor, false, `${code} must share 1A Master Anchor`);
    assert.notEqual(byCode.get(code)?.cameraAngle, 'establishing_wide', `${code} must not reset establishing_wide`);
    assert.ok(byCode.get(code)?.cameraAngle, `${code} cameraAngle must be defined`);
  }
  assert.equal(byCode.get('5A')?.isSceneAnchor, true);
  assert.equal(byCode.get('5A')?.cameraAngle, 'establishing_wide');

  // 5. cover_image picks top 2 opposing characters in a dramatic medium two-shot
  const chain = await generateOfflineProductionChain({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput: multiSceneScript,
    existingOutputs: [multiSceneScript],
    characters: chars,
    locations: locs,
    groupingMode: 'one_line_per_shot'
  });
  const cover = (chain.imageGen.result.platform?.cover_image || {}) as Record<string, unknown>;
  const coverPrompt = String(cover.base_prompt_en || '');
  assert.match(coverPrompt, /dramatic medium two-shot/i);
  assert.match(coverPrompt, /facing off against/i);
  assert.match(coverPrompt, /CHAR_16/);
  assert.match(coverPrompt, /CHAR_15/);
  assert.deepEqual(cover.characters_present, ['CHAR_16', 'CHAR_15']);

  // 6. wrapCaptionMaxTwoLines preserves unbreakable Vietnamese compounds
  const wrapped1 = wrapCaptionMaxTwoLines('Hai vợ chồng mình sẽ quyết định ra ở riêng sớm thôi', 30).split('\n');
  assert.ok(!wrapped1.some((line) => line.endsWith(' ra ở') || line.startsWith('riêng')), `Should not split "ra ở riêng": ${JSON.stringify(wrapped1)}`);
  const wrapped2 = wrapCaptionMaxTwoLines('Ngôi nhà này tuy nhỏ nhưng tình thương vẫn lớn hơn nhiều', 32).split('\n');
  assert.ok(!wrapped2.some((line) => line.endsWith(' lớn') && !line.endsWith(' lớn hơn')), `Should not split "lớn hơn": ${JSON.stringify(wrapped2)}`);
});

test('quota_saver mode (<=26 words) merges exact 5 same-speaker pairs (29 -> 24 video, 23 with static Ken Burns), keeps 100% verbatim dialogue, protects 1A/3F/4C, and syncs Flow & Muse AI v2.2', async () => {
  const chars: ChannelCharacter[] = [
    {
      id: 'c15',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_15',
      name: 'Mai',
      roleVi: 'nữ, 28 tuổi — vợ Phong',
      visualDnaVi: 'Nữ 28 tuổi, gương mặt hiền lành khắc khổ, tóc buộc thấp',
      visualDnaEn: '28-year-old Vietnamese woman, gentle kind face, weathered humble features, low tied black hair',
      defaultOutfitEn: 'worn dusty-pink puff-sleeve blouse, gray fabric trousers, beige sandals',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    },
    {
      id: 'c16',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_16',
      name: 'Phong',
      roleVi: 'nam, 34 tuổi — chồng Mai',
      visualDnaVi: 'Nam 34 tuổi, dáng đậm, mặt gia trưởng',
      visualDnaEn: '34-year-old Vietnamese man, sturdy build, stern face',
      defaultOutfitEn: 'white sleeveless tank top, black fabric trousers',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    },
    {
      id: 'c17',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'CHAR_17',
      name: 'Tuấn',
      roleVi: 'nam, 30 tuổi — em trai Phong',
      visualDnaVi: 'Nam 30 tuổi, hiền, thẳng tính',
      visualDnaEn: '30-year-old Vietnamese man, honest humble features',
      defaultOutfitEn: 'loose navy-blue t-shirt, black cotton shorts, black sandals',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    }
  ];

  const locs: ChannelLocation[] = [
    {
      id: 'l4',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_04',
      nameVi: 'Phòng khách nhà cấp 4 nông thôn',
      settingDnaVi: 'Phòng khách nhà cấp 4, bàn ăn đá trắng vân xám chân đồng giữa phòng',
      settingDnaEn: 'modest rural Vietnamese living room featuring white marble dining table with gray veins and gold-bronze legs',
      lightingTimeEn: 'natural daylight through window',
      keyPropsEn: 'dining table, rice bowls',
      colorPaletteEn: 'warm neutral',
      negativeTraitsEn: '',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    },
    {
      id: 'l5',
      ownerId: 'uid_test',
      channelId: 'chan_test',
      code: 'LOC_05',
      nameVi: 'Hiên trước cửa chính',
      settingDnaVi: 'Hiên trước cửa chính ngoài trời dưới mái hiên',
      settingDnaEn: 'front porch under eaves outside the main doorway',
      lightingTimeEn: 'natural daylight',
      keyPropsEn: 'wooden front door, stone steps',
      colorPaletteEn: 'muted daylight',
      negativeTraitsEn: '',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    }
  ];

  // Exact 29-line dialogue script matching scenes 1–5 with the 5 mergeable same-speaker pairs:
  // 2E+2F, 2G+2H, 3A+3B, 3D+3E, 3H+3I; plus 1A complex anchor, 2J static silent, 3F/4C moving silent.
  const lines = [
    // Scene 1 (4 lines: 1A..1D) — 1A has complex action (pushing bowl) so 1A+1B must NOT merge!
    { scene_no: 1, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'gia trưởng', stage_direction: 'Mai đặt bát cơm và kéo ghế ngồi xuống, Phong đẩy mạnh bát cơm lại về phía cô.', line_vi: 'Ai cho cô ngồi chung mâm?' },
    { scene_no: 1, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'coi thường', stage_direction: '', line_vi: 'Đàn bà thì xuống bếp.' },
    { scene_no: 1, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'ngạc nhiên buồn', stage_direction: 'Mai nhìn Phong sững sờ.', line_vi: 'Em cũng là vợ anh mà.' },
    { scene_no: 1, speaker_code: 'CHAR_17', speaker_name: 'Tuấn', emotion_tone: 'đồng tình', stage_direction: 'Tuấn cúi mặt né tránh.', line_vi: 'Chị xuống bếp cho xong.' },
    // Scene 2 (10 lines: 2A..2J) — pairs: 2E+2F (same speaker), 2G+2H (slam table + angry + 20 words!), 2J static silent
    { scene_no: 2, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'bình tĩnh', stage_direction: 'Mai ngồi thẳng.', line_vi: 'Em nấu cả bữa cơm này.' },
    { scene_no: 2, speaker_code: 'CHAR_17', speaker_name: 'Tuấn', emotion_tone: 'hùa theo', stage_direction: 'Tuấn gắp thức ăn.', line_vi: 'Thôi chị cứ nghe anh đi.' },
    { scene_no: 2, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'hống hách', stage_direction: 'Phong chỉ tay.', line_vi: 'Nhà này tôi quyết định.' },
    { scene_no: 2, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'nhẹ nhàng', stage_direction: 'Mai cầm đôi đũa.', line_vi: 'Em cũng đi làm kiếm tiền.' },
    { scene_no: 2, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'lạnh lùng', stage_direction: 'Phong khoanh tay.', line_vi: 'Tiền cô kiếm được bao nhiêu.' },
    { scene_no: 2, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'mỉa mai', stage_direction: '', line_vi: 'Đừng kể công trong nhà này.' },
    { scene_no: 2, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'bình thường', stage_direction: 'Phong đập tay mạnh xuống bàn rồi đứng dậy quát.', line_vi: 'Đàn bà thì biết điều đi.' },
    { scene_no: 2, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'tức giận quát lớn', stage_direction: '', line_vi: 'Không ngồi chung mâm với đàn ông là phép tắc nhà này từ xưa rồi.' },
    { scene_no: 2, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'tủm tủi', stage_direction: 'Mai siết tay run.', line_vi: 'Anh chưa bao giờ tôn trọng em.' },
    { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'nghẹn ngào', stage_direction: 'Mai mắt đỏ hoe, lặng lẽ đặt đũa xuống bát rồi nhìn thẳng Phong.', line_vi: '' },
    // Scene 3 (9 lines: 3A..3I) — pairs: 3A+3B, 3D+3E, 3H+3I; 3F moving silent (grab bag/go to door!)
    { scene_no: 3, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'điềm tĩnh', stage_direction: 'Mai nhìn hai anh em.', line_vi: 'Bữa cơm hôm nay ngon lắm.' },
    { scene_no: 3, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'cứng rắn', stage_direction: '', line_vi: 'Nhưng em không nuốt nổi nữa.' },
    { scene_no: 3, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'thách thức', stage_direction: 'Phong nhếch mép.', line_vi: 'Không ăn thì thôi vậy.' },
    { scene_no: 3, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'bình tĩnh', stage_direction: 'Mai đứng bên bàn.', line_vi: 'Em sống vì cái nhà này.' },
    { scene_no: 3, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'nghiêm nghị', stage_direction: '', line_vi: 'Nhưng em không phải người ở.' },
    { scene_no: 3, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'dứt khoát', stage_direction: 'Mai đứng dậy đi tới cửa chính lấy túi vải đeo lên vai.', line_vi: '' },
    { scene_no: 3, speaker_code: 'CHAR_17', speaker_name: 'Tuấn', emotion_tone: 'lo lắng', stage_direction: 'Tuấn ngoái nhìn.', line_vi: 'Chị định đi đâu bây giờ?' },
    { scene_no: 3, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'bực tức', stage_direction: 'Phong gằn giọng.', line_vi: 'Cứ để cô ta đi đi.' },
    { scene_no: 3, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'coi thường', stage_direction: '', line_vi: 'Rồi tối cũng tự mò về.' },
    // Scene 4 (4 lines: 4A..4D) — 4C moving silent (open door & leave!)
    { scene_no: 4, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'lạnh lùng', stage_direction: 'Mai quay đầu nhìn Phong.', line_vi: 'Anh giữ phép tắc đó đi.' },
    { scene_no: 4, speaker_code: 'CHAR_16', speaker_name: 'Phong', emotion_tone: 'gắt gỏng', stage_direction: 'Phong quay mặt.', line_vi: 'Bước ra khỏi nhà đừng về!' },
    { scene_no: 4, speaker_code: 'SILENT', speaker_name: 'Hành động', emotion_tone: 'lặng lẽ', stage_direction: 'Mai mở cửa chính bước ra ngoài rồi khép cửa lại sau lưng.', line_vi: '' },
    { scene_no: 4, speaker_code: 'CHAR_17', speaker_name: 'Tuấn', emotion_tone: 'hối hận', stage_direction: 'Tuấn ngồi thẫn thờ.', line_vi: 'Anh ơi hay là gọi chị.' },
    // Scene 5 (2 lines: 5A..5B)
    { scene_no: 5, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'nhẹ nhõm', stage_direction: 'Mai bước xuống bậc thềm dưới hiên.', line_vi: 'Từ nay em sống cho mình.' },
    { scene_no: 5, speaker_code: 'CHAR_15', speaker_name: 'Mai', emotion_tone: 'kiên quyết', stage_direction: 'Mai nhìn thẳng về phía trước.', line_vi: 'Em sẽ không quay lại đâu.' }
  ];
  assert.equal(lines.length, 29);

  const scriptOutput: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    result: {
      core: {
        raw_convert_meta: {
          sceneLocations: [
            { scene_no: 1, location_code: 'LOC_04', time_label: 'Trưa' },
            { scene_no: 2, location_code: 'LOC_04', time_label: 'Trưa' },
            { scene_no: 3, location_code: 'LOC_04', time_label: 'Trưa' },
            { scene_no: 4, location_code: 'LOC_04', time_label: 'Trưa' },
            { scene_no: 5, location_code: 'LOC_05', time_label: 'Trưa' }
          ]
        }
      },
      platform: { dialogue_lines: lines },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  // Static Ken Burns eligibility checks directly
  assert.equal(isEligibleForStaticKenBurns('Mai mắt đỏ hoe, lặng lẽ đặt đũa xuống bát rồi nhìn thẳng Phong.', 'nghẹn ngào'), true);
  assert.equal(isEligibleForStaticKenBurns('Mai đứng dậy đi tới cửa chính lấy túi vải đeo lên vai.', 'dứt khoát'), false);
  assert.equal(isEligibleForStaticKenBurns('Mai mở cửa chính bước ra ngoài rồi khép cửa lại sau lưng.', 'lặng lẽ'), false);

  // 1) one_line_per_shot baseline = 29; smart_turn remains backward compatible
  const oneLineTurns = buildOfflineTurnsFromScript({
    scriptResult: scriptOutput.result,
    locations: locs,
    characters: chars,
    groupingMode: 'one_line_per_shot'
  });
  assert.equal(oneLineTurns.length, 29);

  const smartTurns = buildOfflineTurnsFromScript({
    scriptResult: scriptOutput.result,
    locations: locs,
    characters: chars,
    groupingMode: 'smart_turn'
  });
  assert.ok(smartTurns.every((t) => !t.renderMode), 'smart_turn must never emit static_ken_burns');

  // 2) quota_saver without Ken Burns = 24 clips (exact 5 pairs merged, 1A+1B NOT merged!)
  const quotaNoKbTurns = buildOfflineTurnsFromScript({
    scriptResult: scriptOutput.result,
    locations: locs,
    characters: chars,
    groupingMode: 'quota_saver',
    useKenBurnsForStaticSilent: false
  });
  assert.equal(quotaNoKbTurns.length, 24, `Expected 24 clips, got ${quotaNoKbTurns.length}`);
  assert.equal(quotaNoKbTurns.filter((t) => t.sourceLineCount === 2).length, 5);
  assert.equal(quotaNoKbTurns[0].shotCode, '1A');
  assert.equal(quotaNoKbTurns[0].sourceLineCount, 1, '1A complex Cluster Master must NOT merge with 1B');
  assert.equal(quotaNoKbTurns[0].combinedLineVi, lines[0].line_vi);

  // 3) Verbatim 100% spoken text preservation
  const originalSpokenJoined = lines.map((l) => l.line_vi.trim()).filter(Boolean).join(' ');
  const quotaSpokenJoined = quotaNoKbTurns.map((t) => t.combinedLineVi.trim()).filter(Boolean).join(' ');
  assert.equal(quotaSpokenJoined, originalSpokenJoined);

  // Verify every merged clip is <= 26 words and <= 8.5s
  for (const t of quotaNoKbTurns) {
    if (!t.isSilent) {
      assert.ok(countWords(t.combinedLineVi) <= QUOTA_SAVER_MAX_WORDS_PER_CLIP, `${t.shotCode} exceeded 26 words`);
      assert.ok(t.estimatedDurationSec <= 8.5, `${t.shotCode} exceeded 8.5s`);
    }
  }

  // 4) quota_saver WITH Ken Burns (default true) = 24 total shots (23 AI video + 1 static_ken_burns)
  const chain = await generateOfflineProductionChain({
    item: {
      ...SAMPLE_ITEM,
      topic: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết'
    },
    ownerId: 'uid_test',
    channelId: 'chan_test',
    platformId: 'tiktok',
    scriptOutput,
    existingOutputs: [scriptOutput],
    characters: chars,
    locations: locs,
    groupingMode: 'quota_saver'
  });

  assert.equal(chain.useKenBurnsForStaticSilent, true);
  assert.equal(chain.stats.totalShots, 24);
  assert.equal(chain.stats.kenBurnsShots, 1);
  assert.equal(chain.stats.videoShots, 23);
  assert.equal(chain.stats.longSingleLines, 0, 'Merged 20-26w clips must NOT trigger red long-line warning');

  const kbTurns = chain.turns.filter((t) => t.renderMode === 'static_ken_burns');
  assert.equal(kbTurns.length, 1);
  // 2E+2F merged (1 shift), 2G+2H merged (1 shift) -> old 2J becomes 2H
  assert.equal(kbTurns[0].sceneNo, 2);
  assert.match(kbTurns[0].stageDirectionVi, /đặt đũa/i);

  // Moving SILENT shots (scene 3 & scene 4) MUST remain 'video'
  const scene3Silent = chain.turns.find((t) => t.sceneNo === 3 && t.isSilent)!;
  const scene4Silent = chain.turns.find((t) => t.sceneNo === 4 && t.isSilent)!;
  assert.ok(!scene3Silent.renderMode || scene3Silent.renderMode === 'video');
  assert.ok(!scene4Silent.renderMode || scene4Silent.renderMode === 'video');

  // 5) Merged 2G+2H (now shot 2F) preserves table-slam stand-up + higher intensity angry tone + >=3s
  const mergedSlam = chain.turns.find((t) => /đập tay mạnh xuống bàn/.test(t.stageDirectionVi))!;
  assert.equal(mergedSlam.sourceLineCount, 2);
  assert.equal(mergedSlam.mappedEmotionEn, 'angry and confrontational');
  assert.ok(mergedSlam.estimatedDurationSec >= 3.0);
  assert.ok(countWords(mergedSlam.combinedLineVi) >= 20);

  // 6) Sync 6a <-> 6b & verify BOTH Google Flow/Whisk AND Muse AI v2.2 + PHẦN 5
  const synced = syncImageAndVideoStoryboards(
    JSON.stringify(chain.imageGen.result),
    JSON.stringify(chain.videoGen.result)
  );
  assert.equal(synced.imageStatus.ok, true);
  assert.equal(synced.videoStatus.ok, true);
  assert.equal(synced.videoStatus.matchedCount, 24);
  assert.equal(synced.videoStatus.mismatchWarningVi, undefined);

  const sceneBible = synced.imageStatus.ok ? synced.imageStatus.sceneBible : [];

  const musePack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
    frames: synced.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    includeMusePhase5PostSpec: true
  });

  const flowPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
    frames: synced.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync'
  });

  const museShotCodes = musePack.shots.filter((s) => s.sceneNumber !== null).map((s) => s.shotCode);
  const flowShotCodes = flowPack.shots.filter((s) => s.sceneNumber !== null).map((s) => s.shotCode);
  assert.deepEqual(museShotCodes, flowShotCodes);
  assert.equal(museShotCodes.length, 24);

  // Static Ken Burns shot in Muse AI & Google Flow emits SKIP VIDEO GEN instead of AI motion prompt
  const kbShotCode = kbTurns[0].shotCode;
  assert.match(musePack.sectionTexts.part4Shots, new RegExp(`\\(${kbShotCode}\\)[^\\n]*\\[STATIC_KEN_BURNS\\]`));
  assert.match(musePack.sectionTexts.part4Shots, /\[SKIP VIDEO GEN — STATIC KEN BURNS FROM START FRAME\]/);
  assert.match(flowPack.sectionTexts.part4Shots, /\[SKIP VIDEO GEN — STATIC KEN BURNS FROM START FRAME\]/);
  assert.match(musePack.part5PostProductionSpec || '', new RegExp(`${kbShotCode} \\| target 3\\.0–3\\.5s \\| static_ken_burns`));
  assert.match(musePack.part5PostProductionSpec || '', /ffmpeg zoompan/i);

  // Merged slam+20w shot gets brisk pacing in Muse AI + tight_dialogue with opening impact SFX in PHẦN 5
  const slamMuseShot = musePack.shots.find((s) => s.shotCode === mergedSlam.shotCode)!;
  assert.match(
    slamMuseShot.motionPromptEn,
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./
  );
  assert.match(
    musePack.part5PostProductionSpec || '',
    new RegExp(`${mergedSlam.shotCode} \\| target \\d+(?:\\.\\d+)?s \\| tight_dialogue \\| next: clean cut \\(opening SFX: physical impact\\)`)
  );
  assert.match(musePack.part5PostProductionSpec || '', /split 20–26 word lines by punctuation\/clause/);

  // Workflow template v2.2 documents Ken Burns skip & ffmpeg zoompan
  const tplV22 = getMuseWorkflowTemplate({ includePhase5: true });
  assert.match(tplV22, /SKIP VIDEO GEN — STATIC KEN BURNS FROM START FRAME/);
  assert.match(tplV22, /ffmpeg zoompan/);
});
