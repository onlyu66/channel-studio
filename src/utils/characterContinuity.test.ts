import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ChannelCharacter } from '../types/domain';
import {
  MAX_IMAGE_CONDITIONING_REFS,
  MAX_VIDEO_CONDITIONING_REFS,
  buildCharacterBodyTurnaroundPromptEn,
  buildCharacterPortraitPromptEn,
  buildCharacterTurnaroundPromptEn,
  buildExternalCharacterPromptEn,
  buildExternalRenderPromptForFrame,
  buildFullExternalRenderPack,
  buildShotContinuityPlan,
  buildVideoContinuityPlan,
  createCustomAngleShotForScene,
  extractAutoSyncCharactersFromOutputs,
  extractCastProposalsFromImageOutput,
  findCrossSceneLocationAnchor,
  generateNextCharacterCode,
  groupFramesBySceneWithAnchors,
  isChildShotStaleAgainstAnchor,
  isGenericPlaceholderCharacterDna,
  normalizeBlockingToEnglish,
  normalizeCharacterCode,
  resolveConcreteCharacterVisualSpec,
  stripBelowChestAccessoriesForPortrait,
  stripLowerBodyGarmentsForPortrait,
  transliterateCharacterNamesToAscii,
  transliterateVietnameseToAscii,
  validateChannelCharacterInput
} from './characterContinuity';
import {
  mapCleanFrameToChannelSlotKey,
  parseStoryboardJson,
  syncImageAndVideoStoryboards
} from './cleanFrameStoryboard';
import {
  buildAgentContextXml,
  createDefaultChannelProfile
} from './contextBuilder';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import { getAgentResponseSchema } from '../server/schemas';
import { AgentOutput, Channel } from '../types/domain';

function makeChar(overrides: Partial<ChannelCharacter> & { id: string; code: string; name: string }): ChannelCharacter {
  return {
    ownerId: 'uid_test',
    channelId: 'ch_test',
    roleVi: 'Nhân vật chính',
    visualDnaVi: 'Nữ 26 tuổi, tóc bob đen, mắt nâu',
    visualDnaEn: '26yo Vietnamese woman, sleek black bob hair, warm brown eyes, natural light skin',
    defaultOutfitEn: 'cream linen blazer over white ribbed tee, gold hoop earrings',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

test('character code normalization & next code generator', () => {
  assert.equal(normalizeCharacterCode('char_1'), 'CHAR_01');
  assert.equal(normalizeCharacterCode('CHAR_12'), 'CHAR_12');
  assert.equal(normalizeCharacterCode('', 3), 'CHAR_03');
  assert.equal(
    generateNextCharacterCode([{ code: 'CHAR_01' }, { code: 'CHAR_03' }]),
    'CHAR_04'
  );
  assert.equal(generateNextCharacterCode([]), 'CHAR_01');
});

test('character validation rejects empty name or missing visual DNA', () => {
  const invalid = validateChannelCharacterInput({ name: '', visualDnaEn: '', visualDnaVi: '' });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.length, 2);

  const valid = validateChannelCharacterInput({
    name: 'Minh Anh',
    code: 'CHAR_01',
    visualDnaVi: 'Nữ 26 tuổi, tóc bob đen'
  });
  assert.equal(valid.valid, true);
});

test('buildCharacterBodyTurnaroundPromptEn & buildCharacterPortraitPromptEn produce clean 3-angle Body and Portrait prompts', () => {
  const ch = makeChar({ id: 'c1', code: 'CHAR_01', name: 'Minh Anh', signaturePropsEn: 'silver wristwatch' });
  const bodyPrompt = buildCharacterBodyTurnaroundPromptEn(ch, 'Warm documentary film grading');
  assert.equal(buildCharacterTurnaroundPromptEn(ch, 'Warm documentary film grading'), bodyPrompt);
  assert.match(bodyPrompt, /FULL-BODY turnaround reference sheet/i);
  assert.match(bodyPrompt, /3 consistent standing views/i);
  assert.match(bodyPrompt, /zero text/i);
  assert.match(bodyPrompt, /CHAR_01/);
  assert.match(bodyPrompt, /silver wristwatch/);
  assert.match(bodyPrompt, /5500K studio softbox/i);
  assert.doesNotMatch(bodyPrompt, /Warm documentary film grading/);

  const portraitPrompt = buildCharacterPortraitPromptEn(ch, {
    format: 'standard',
    visualStyleGuide: 'Warm documentary film grading'
  });
  assert.match(portraitPrompt, /CLOSE-UP PORTRAIT reference sheet/i);
  assert.match(portraitPrompt, /3 consistent facial angles/i);
  assert.match(portraitPrompt, /85mm portrait lens/i);
  assert.match(portraitPrompt, /Aspect Ratio: 16:9/i);
  assert.match(portraitPrompt, /zero text/i);
});

test('parseStoryboardJson & groupFramesBySceneWithAnchors handle multi-angle and legacy single-shot', () => {
  const multiJson = JSON.stringify({
    core: {
      visual_style_guide: 'Warm cafe cinematic 35mm',
      cast_sheet: [
        { code: 'CHAR_01', name: 'Minh Anh', visual_dna_en: '26yo woman, black bob' },
        { code: 'CHAR_02', name: 'Đức Huy', visual_dna_en: '30yo man, round glasses' }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: { base_prompt_en: 'Cover frame in cafe', overlay_text_vi: 'Tiêu đề' },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'establishing_wide',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 on left, CHAR_02 on right across wooden cafe table',
          base_prompt_en: 'Wide shot in sunlit cafe with both characters'
        },
        {
          scene: 1,
          shot_code: '1B',
          is_scene_anchor: false,
          camera_angle: 'over_the_shoulder',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'OTS behind CHAR_01 shoulder looking at CHAR_02 on right',
          base_prompt_en: 'Over the shoulder shot of CHAR_02 listening intently'
        }
      ]
    }
  });

  const parsed = parseStoryboardJson(multiJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.frames.length, 3);
  const grouped = groupFramesBySceneWithAnchors(parsed.frames);
  assert.ok(grouped.coverFrame);
  assert.equal(grouped.scenes.length, 1);
  assert.equal(grouped.scenes[0].anchorFrame.shotCode, '1A');
  assert.equal(grouped.scenes[0].childFrames.length, 1);
  assert.equal(grouped.scenes[0].childFrames[0].shotCode, '1B');

  // Slot mapping keeps anchor on scene_1_image (backward-compatible) and child on scene_1_shot_1b_image
  assert.equal(mapCleanFrameToChannelSlotKey(grouped.scenes[0].anchorFrame), 'scene_1_image');
  assert.equal(mapCleanFrameToChannelSlotKey(grouped.scenes[0].childFrames[0]), 'scene_1_shot_1b_image');
});

test('buildShotContinuityPlan caps child shot references at 4 (1 Anchor + max 3 Characters) and warns if Anchor missing', () => {
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'A' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'B' }),
    makeChar({ id: 'c3', code: 'CHAR_03', name: 'C' }),
    makeChar({ id: 'c4', code: 'CHAR_04', name: 'D' })
  ];
  const anchorFrame = {
    id: 'scene-1',
    kind: 'scene' as const,
    label: 'Cảnh 1 · Góc 1A',
    sceneNumber: 1,
    shotCode: '1A',
    cameraAngle: 'establishing_wide' as const,
    isSceneAnchor: true,
    charactersPresent: ['CHAR_01', 'CHAR_02', 'CHAR_03', 'CHAR_04'],
    aspectRatio: '9:16' as const,
    basePromptEn: 'Wide shot of four colleagues in office',
    cleanPrompt: 'Wide shot of four colleagues in office',
    excludedFields: [],
    videoPrompt: null
  };
  const childFrame = createCustomAngleShotForScene({
    sceneNumber: 1,
    existingSceneFrames: [anchorFrame],
    cameraAngle: 'over_the_shoulder',
    charactersPresent: ['CHAR_01', 'CHAR_02', 'CHAR_03', 'CHAR_04'],
    spatialBlocking: 'CHAR_01 left foreground, CHAR_02 right background',
    aspectRatio: '9:16'
  });

  assert.equal(childFrame.shotCode, '1B');
  const allSheetsAvailable = new Set(['c1', 'c2', 'c3', 'c4']);

  const planMissingAnchor = buildShotContinuityPlan({
    frame: childFrame,
    anchorFrame,
    anchorAssetAvailable: false,
    characters: chars,
    availableCharacterSheetIds: allSheetsAvailable,
    provider: 'gemini'
  });
  assert.ok(planMissingAnchor.missingAnchorWarningVi);
  assert.equal(planMissingAnchor.truncatedCharacterCodes.length, 1);
  assert.equal(planMissingAnchor.truncatedCharacterCodes[0], 'CHAR_04');

  const planWithAnchor = buildShotContinuityPlan({
    frame: childFrame,
    anchorFrame,
    anchorAssetAvailable: true,
    characters: chars,
    availableCharacterSheetIds: allSheetsAvailable,
    provider: 'gemini'
  });
  assert.equal(planWithAnchor.missingAnchorWarningVi, null);
  assert.equal(planWithAnchor.activeReferences.length, MAX_IMAGE_CONDITIONING_REFS);
  assert.equal(planWithAnchor.activeReferences[0].role, 'scene_anchor');
  assert.match(planWithAnchor.finalPromptEn, /Reference Image 1 = Scene Master Anchor/i);
  assert.match(planWithAnchor.finalPromptEn, /180-degree/i);

  // AI Horde fallback injects DNA text & provides clear explanation
  const hordePlan = buildShotContinuityPlan({
    frame: childFrame,
    anchorFrame,
    anchorAssetAvailable: true,
    characters: chars,
    availableCharacterSheetIds: allSheetsAvailable,
    provider: 'free-horde'
  });
  assert.ok(hordePlan.hordeFallbackNoteVi);
  assert.match(hordePlan.finalPromptEn, /Locked Character Visual DNA/i);
});

test('extractCastProposalsFromImageOutput matches existing characters and flags new proposals', () => {
  const existing = [makeChar({ id: 'c1', code: 'CHAR_01', name: 'Minh Anh' })];
  const proposals = extractCastProposalsFromImageOutput(
    {
      core: {
        cast_sheet: [
          { code: 'CHAR_01', name: 'Minh Anh', visual_dna_en: '26yo woman' },
          { code: 'CHAR_02', name: 'Quốc Bảo', visual_dna_en: '32yo barista' }
        ]
      }
    },
    existing
  );
  assert.equal(proposals.length, 2);
  assert.equal(proposals[0].matchedCharacterId, 'c1');
  assert.equal(proposals[0].isNewProposal, false);
  assert.equal(proposals[1].matchedCharacterId, null);
  assert.equal(proposals[1].isNewProposal, true);
});

test('syncImageAndVideoStoryboards matches clips by shot_code first, then scene', () => {
  const imgJson = JSON.stringify({
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        { scene: 1, shot_code: '1A', is_scene_anchor: true, base_prompt_en: 'Anchor 1A' },
        { scene: 1, shot_code: '1B', is_scene_anchor: false, base_prompt_en: 'OTS 1B' }
      ]
    }
  });
  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        { scene: 1, shot_code: '1A', duration_sec: 4, motion_prompt_en: 'Slow push-in on wide cafe' },
        { scene: 1, shot_code: '1B', duration_sec: 3, motion_prompt_en: 'Subtle rack focus on speaker' }
      ]
    }
  });
  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  assert.equal(synced.videoStatus.ok, true);
  assert.equal(synced.videoStatus.matchedCount, 2);
  assert.equal(synced.frames[0].videoPrompt?.motionPromptEn, 'Slow push-in on wide cafe');
  assert.equal(synced.frames[1].videoPrompt?.motionPromptEn, 'Subtle rack focus on speaker');
});

test('buildVideoContinuityPlan enforces 6-image Omni Flash cap and builds Google Flow package', () => {
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'A' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'B' }),
    makeChar({ id: 'c3', code: 'CHAR_03', name: 'C' }),
    makeChar({ id: 'c4', code: 'CHAR_04', name: 'D' }),
    makeChar({ id: 'c5', code: 'CHAR_05', name: 'E' })
  ];
  const plan = buildVideoContinuityPlan({
    shotCode: '1B',
    sceneNumber: 1,
    motionPromptEn: 'Gentle push-in while CHAR_01 nods warmly',
    cameraMovement: 'Slow dolly in',
    durationSec: 5,
    aspectRatio: '9:16',
    hasStartFrame: true,
    hasEndFrame: true,
    charactersInShot: chars,
    availableCharacterSheetIds: new Set(['c1', 'c2', 'c3', 'c4', 'c5']),
    previousInteractionId: 'int_prev_1A'
  });

  assert.equal(plan.totalReferenceImages, MAX_VIDEO_CONDITIONING_REFS);
  assert.equal(plan.includedCharacterCodes.length, 4); // 6 - startFrame(1) - endFrame(1) = 4
  assert.deepEqual(plan.omittedCharacterCodes, ['CHAR_05']);
  assert.equal(plan.chainedPreviousInteractionId, 'int_prev_1A');
  assert.match(plan.omniPromptEn, /Start Frame/i);
  assert.match(plan.omniPromptEn, /End Frame/i);
  assert.match(plan.googleFlowCopyPackage, /GÓI CONTINUITY VIDEO/i);
});

test('isChildShotStaleAgainstAnchor detects when Anchor 1A is newer than child shot 1B', () => {
  assert.equal(
    isChildShotStaleAgainstAnchor('2026-05-01T10:05:00.000Z', '2026-05-01T10:00:00.000Z'),
    true
  );
  assert.equal(
    isChildShotStaleAgainstAnchor('2026-05-01T10:00:00.000Z', '2026-05-01T10:05:00.000Z'),
    false
  );
});

test('buildAgentContextXml injects <channel_characters> for image_gen/video_gen and omits for analytics', () => {
  const plat = getPresetPlatformProfiles('local')[0];
  const channel: Channel = {
    id: 'ch_test',
    ownerId: 'local',
    name: 'Kênh Test',
    platformId: plat.id,
    channelType: plat.channelTypes[0] || 'Short',
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z'
  };
  const chars = [
    makeChar({
      id: 'c1',
      code: 'CHAR_01',
      name: 'Minh Anh',
      visualDnaEn: '26yo Vietnamese woman, bob hair, round glasses',
      defaultOutfitEn: 'olive linen blazer'
    })
  ];

  const imgOut: AgentOutput = {
    id: 'out_6a',
    ownerId: 'local',
    channelId: channel.id,
    itemId: 'item_1',
    agentId: 'image_gen',
    platformIdAtCreation: plat.id,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    inputHash: 'h1',
    result: {
      core: {
        character_consistency_notes: 'Keep CHAR_01 olive linen blazer consistent',
        cast_sheet: [{ code: 'CHAR_01', name: 'Minh Anh' }]
      },
      platform: {
        scene_images: [{ scene: 1, shot_code: '1A', prompt_en: 'Wide shot cafe' }]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: '2026-05-01T00:00:00.000Z',
    approvedAt: '2026-05-01T00:00:00.000Z'
  };

  const ctxImage = buildAgentContextXml({
    agentId: 'image_gen',
    channel,
    platformProfile: plat,
    approvedOutputs: [],
    itemId: 'item_1',
    channelCharacters: chars
  });
  assert.match(ctxImage.contextXml, /<channel_characters>/);
  assert.match(ctxImage.contextXml, /CHAR_01/);
  assert.match(ctxImage.contextXml, /olive linen blazer/);

  const ctxVideo = buildAgentContextXml({
    agentId: 'video_gen',
    channel,
    platformProfile: plat,
    approvedOutputs: [imgOut],
    itemId: 'item_1',
    channelCharacters: chars
  });
  assert.match(ctxVideo.contextXml, /<channel_characters>/);
  assert.match(ctxVideo.contextXml, /character_consistency_notes/);
  assert.match(ctxVideo.contextXml, /cast_sheet/);

  const ctxAnalytics = buildAgentContextXml({
    agentId: 'analytics',
    channel,
    platformProfile: plat,
    approvedOutputs: [],
    channelCharacters: chars
  });
  assert.doesNotMatch(ctxAnalytics.contextXml, /<channel_characters>/);
});

test('getAgentResponseSchema exposes cast_sheet, scene_bible, location_id, and multi-angle fields on image_gen & video_gen', () => {
  const imageSchema = getAgentResponseSchema('image_gen') as unknown as {
    properties: {
      core: { properties: Record<string, unknown>; required: string[] };
      platform: {
        properties: {
          cover_image: { properties: Record<string, unknown> };
          scene_images: { items: { properties: Record<string, unknown> } };
        };
      };
    };
  };
  assert.ok(imageSchema.properties.core.properties.cast_sheet);
  assert.ok(imageSchema.properties.core.properties.scene_bible);
  assert.ok(imageSchema.properties.core.required.includes('cast_sheet'));
  assert.ok(imageSchema.properties.core.required.includes('scene_bible'));
  assert.ok(imageSchema.properties.platform.properties.cover_image.properties.characters_present);
  assert.ok(imageSchema.properties.platform.properties.cover_image.properties.location_id);

  const sceneItemProps = imageSchema.properties.platform.properties.scene_images.items.properties;
  for (const field of [
    'shot_code',
    'is_scene_anchor',
    'camera_angle',
    'location_id',
    'characters_present',
    'spatial_blocking'
  ]) {
    assert.ok(sceneItemProps[field], `Expected image_gen scene_images to define ${field}`);
  }

  const videoSchema = getAgentResponseSchema('video_gen') as unknown as {
    properties: {
      platform: { properties: { scene_clips: { items: { properties: Record<string, unknown> } } } };
    };
  };
  const clipProps = videoSchema.properties.platform.properties.scene_clips.items.properties;
  assert.ok(clipProps.shot_code);
  assert.ok(clipProps.location_id);
  assert.ok(clipProps.characters_present);
});

test('extractAutoSyncCharactersFromOutputs syncs from dialogue_lines, enriches from cast_sheet, filters NARRATOR, and preserves locked manual sheets', () => {
  // Step 1: Script runs first with dialogue_lines (includes NARRATOR that must be skipped)
  const scriptResult = {
    platform: {
      dialogue_lines: [
        { speaker_code: 'NARRATOR', speaker_name: 'Người dẫn', line_vi: 'Câu chuyện bắt đầu...' },
        { speaker_code: 'CHAR_01', speaker_name: 'Mẹ chồng', emotion_tone: 'sắc sảo', line_vi: 'Đưa sổ đi chợ đây!' },
        { speaker_code: 'CHAR_02', speaker_name: 'Con dâu', emotion_tone: 'bình tĩnh', line_vi: 'Dạ mẹ xem sao kê luôn ạ.' }
      ]
    }
  };
  const step1 = extractAutoSyncCharactersFromOutputs({
    scriptResult,
    existingCharacters: [],
    channelId: 'ch_demo',
    ownerId: 'uid_1',
    nowIso: '2026-06-01T10:00:00.000Z'
  });
  assert.equal(step1.newlyAddedCount, 2);
  assert.equal(step1.mergedCharacters.length, 2);
  assert.deepEqual(
    step1.mergedCharacters.map((c) => `${c.code}:${c.name}`),
    ['CHAR_01:Mẹ chồng', 'CHAR_02:Con dâu']
  );

  // Simulate user locking a reference sheet & custom DNA on CHAR_01
  const afterManualLock = step1.mergedCharacters.map((c) =>
    c.code === 'CHAR_01'
      ? {
          ...c,
          visualDnaEn: 'Custom locked mother-in-law DNA',
          referenceSheetLocalKey: 'sheet_key_char01'
        }
      : c
  );

  // Step 2: Agent 6a finishes with detailed cast_sheet
  const imageResult = {
    core: {
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Mẹ chồng',
          visual_dna_en: '55yo Vietnamese woman, neat bun',
          default_outfit_en: 'dark green ao ba ba'
        },
        {
          code: 'CHAR_02',
          name: 'Con dâu',
          visual_dna_vi: 'Nữ 28 tuổi, tóc buộc thấp',
          visual_dna_en: '28yo Vietnamese woman, low ponytail, warm oval face',
          default_outfit_en: 'cream cotton shirt and linen apron'
        }
      ]
    }
  };
  const step2 = extractAutoSyncCharactersFromOutputs({
    imageResult,
    scriptResult,
    existingCharacters: afterManualLock,
    channelId: 'ch_demo',
    ownerId: 'uid_1',
    nowIso: '2026-06-01T10:05:00.000Z'
  });
  assert.equal(step2.newlyAddedCount, 0);
  assert.equal(step2.mergedCharacters.length, 2);
  const char1 = step2.mergedCharacters.find((c) => c.code === 'CHAR_01')!;
  const char2 = step2.mergedCharacters.find((c) => c.code === 'CHAR_02')!;
  // CHAR_01 manual DNA & sheet preserved, empty outfit enriched
  assert.equal(char1.visualDnaEn, 'Custom locked mother-in-law DNA');
  assert.equal(char1.referenceSheetLocalKey, 'sheet_key_char01');
  assert.equal(char1.defaultOutfitEn, 'dark green ao ba ba');
  // CHAR_02 placeholder DNA replaced with detailed 6a DNA
  assert.equal(char2.visualDnaEn, '28yo Vietnamese woman, low ponytail, warm oval face');
  assert.equal(char2.defaultOutfitEn, 'cream cotton shirt and linen apron');

  // Step 3: Legacy 6a output with only prose character_consistency_notes (no cast_sheet)
  const legacyRes = extractAutoSyncCharactersFromOutputs({
    imageResult: {
      core: {
        character_consistency_notes:
          'Mẹ chồng (55 tuổi, tóc búi gọn, mặc áo bà ba xanh đậm) luôn giữ ánh mắt sắc sảo. Con dâu (28 tuổi, tóc buộc thấp, áo sơ mi kem) có gương mặt điềm tĩnh. Bối cảnh căn bếp ấm áp.'
      }
    },
    existingCharacters: [],
    channelId: 'ch_legacy',
    ownerId: 'uid_1'
  });
  assert.equal(legacyRes.newlyAddedCount, 2);
  assert.deepEqual(
    legacyRes.mergedCharacters.map((c) => c.name),
    ['Mẹ chồng', 'Con dâu']
  );
});

test('buildShotContinuityPlan auto-infers characters, injects scene_bible DNA, and links cross-scene Location Master Anchor', () => {
  const json = JSON.stringify({
    core: {
      visual_style_guide: 'Warm natural Vietnamese family drama, 35mm film',
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Mẹ chồng',
          visual_dna_en: '55yo Vietnamese woman, bun hair, jade bangle',
          default_outfit_en: 'dark green ao ba ba'
        },
        {
          code: 'CHAR_02',
          name: 'Con dâu',
          visual_dna_en: '28yo Vietnamese woman, low ponytail',
          default_outfit_en: 'cream shirt'
        }
      ],
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Phòng ăn gia đình',
          setting_dna_en: 'Cozy Vietnamese family dining room with dark teak table and tiled floor',
          lighting_time_en: 'Warm golden evening overhead pendant lamp',
          key_props_en: 'market ledger notebook, smartphone, ceramic tea pot',
          color_palette_en: 'warm amber, cream wall, deep teal accents'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'establishing_wide',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          base_prompt_en: 'Wide establishing shot at family dining table'
        },
        {
          scene: 2,
          shot_code: '2A',
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          // Deliberately omit characters_present to test name/code auto-inference
          base_prompt_en: 'Medium shot as Con dau slides her smartphone toward CHAR_01 across the table'
        }
      ]
    }
  });

  const parsed = parseStoryboardJson(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.sceneBible?.length, 1);
  assert.equal(parsed.frames[1].locationId, 'LOC_01');

  const scene2Frame = parsed.frames[1];
  const locAnchor = findCrossSceneLocationAnchor(scene2Frame, parsed.frames);
  assert.ok(locAnchor);
  assert.equal(locAnchor.shotCode, '1A');

  const plan = buildShotContinuityPlan({
    frame: scene2Frame,
    anchorFrame: scene2Frame,
    locationAnchorFrame: locAnchor,
    locationAnchorSlotKey: 'scene_1_image',
    locationAnchorAssetAvailable: true,
    characters: [],
    castSheetFallback: parsed.castSheet,
    sceneBible: parsed.sceneBible,
    availableCharacterSheetIds: new Set(),
    provider: 'gemini'
  });

  assert.deepEqual(plan.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.equal(plan.matchedLocation?.id, 'LOC_01');
  assert.equal(plan.activeReferences.length, 1);
  assert.equal(plan.activeReferences[0].isLocationAnchor, true);
  assert.match(plan.finalPromptEn, /Location Master Anchor LOC_01/i);
  assert.match(plan.finalPromptEn, /Locked Environment \(LOC_01\)/i);
  assert.match(plan.finalPromptEn, /dark teak table/i);
  assert.match(plan.finalPromptEn, /- CHAR_01:/);
  assert.match(plan.finalPromptEn, /- CHAR_02:/);
  assert.doesNotMatch(plan.finalPromptEn, /Mẹ chồng|Con dâu/);
});

test('buildAgentContextXml forwards script body & evidence to image_gen and scene_bible to video_gen', () => {
  const plat = getPresetPlatformProfiles('local')[0];
  const channel: Channel = {
    id: 'ch_ctx',
    ownerId: 'local',
    name: 'Kênh Gia Đình',
    platformId: plat.id,
    channelType: plat.channelTypes[0] || 'Short',
    status: 'active',
    profile: createDefaultChannelProfile(),
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z'
  };
  const scriptOut: AgentOutput = {
    id: 'out_script',
    ownerId: 'local',
    channelId: channel.id,
    itemId: 'item_1',
    agentId: 'script',
    platformIdAtCreation: plat.id,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    inputHash: 'h_s',
    result: {
      core: {
        key_message: 'Minh bạch tài chính gia đình',
        evidence: ['Quyển sổ đi chợ cũ đặt cạnh điện thoại mở sao kê'],
        story_beats: ['Nhịp 1: Mẹ chồng mở sổ']
      },
      platform: {
        script: { hook: 'Mẹ chồng gõ sổ đi chợ xuống bàn cơm' },
        dialogue_lines: [{ speaker_code: 'CHAR_01', speaker_name: 'Mẹ chồng', line_vi: 'Ghi chép đâu?' }]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: '2026-05-01T00:00:00.000Z',
    approvedAt: '2026-05-01T00:00:00.000Z'
  };
  const imgOut: AgentOutput = {
    id: 'out_img',
    ownerId: 'local',
    channelId: channel.id,
    itemId: 'item_1',
    agentId: 'image_gen',
    platformIdAtCreation: plat.id,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    inputHash: 'h_i',
    result: {
      core: {
        scene_bible: [{ id: 'LOC_01', name_vi: 'Bếp ăn', setting_dna_en: 'Warm kitchen' }],
        cast_sheet: [{ code: 'CHAR_01', name: 'Mẹ chồng' }]
      },
      platform: { scene_images: [{ scene: 1, shot_code: '1A', location_id: 'LOC_01', base_prompt_en: 'Wide' }] },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: '2026-05-01T00:00:00.000Z',
    approvedAt: '2026-05-01T00:00:00.000Z'
  };

  const ctxImage = buildAgentContextXml({
    agentId: 'image_gen',
    channel,
    platformProfile: plat,
    approvedOutputs: [scriptOut],
    itemId: 'item_1'
  });
  assert.match(ctxImage.contextXml, /Quyển sổ đi chợ cũ/);
  assert.match(ctxImage.contextXml, /Mẹ chồng gõ sổ đi chợ xuống bàn cơm/);

  const ctxVideo = buildAgentContextXml({
    agentId: 'video_gen',
    channel,
    platformProfile: plat,
    approvedOutputs: [scriptOut, imgOut],
    itemId: 'item_1'
  });
  assert.match(ctxVideo.contextXml, /scene_bible/);
  assert.match(ctxVideo.contextXml, /LOC_01/);
});

test('buildExternalCharacterPromptEn formats separate Portrait and Full-Body prompts for Standard and Midjourney', () => {
  const ch = makeChar({
    id: 'c_mc',
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    visualDnaEn: '55yo Vietnamese woman, neat grey-streaked bun, sharp eyes, pearl stud earrings',
    defaultOutfitEn: 'dark emerald silk ao ba ba, jade bangle on left wrist',
    signaturePropsEn: 'worn blue market ledger notebook'
  });

  const bodyStd = buildExternalCharacterPromptEn(ch, {
    format: 'standard',
    visualStyleGuide: 'Naturalistic Vietnamese family drama, 35mm cinematic lighting',
    part: 'body'
  });
  assert.match(bodyStd, /Character Identity \(CHAR_01\)/);
  assert.doesNotMatch(bodyStd, /Mẹ chồng/);
  assert.match(bodyStd, /FULL-BODY turnaround reference sheet/i);
  assert.match(bodyStd, /55yo Vietnamese woman/);
  assert.match(bodyStd, /dark emerald silk ao ba ba/);
  assert.match(bodyStd, /worn blue market ledger notebook/);
  assert.match(bodyStd, /Aspect Ratio: 16:9/i);
  assert.match(bodyStd, /zero text/i);
  assert.doesNotMatch(bodyStd, /--ar /);

  const bodyMj = buildExternalCharacterPromptEn(ch, {
    format: 'midjourney',
    visualStyleGuide: 'Naturalistic Vietnamese family drama, 35mm cinematic lighting',
    part: 'body'
  });
  assert.match(bodyMj, /Character Identity \(CHAR_01\)/);
  assert.doesNotMatch(bodyMj, /Mẹ chồng/);
  assert.match(bodyMj, /FULL-BODY turnaround reference sheet/i);
  assert.match(bodyMj, /--ar 16:9 --style raw --no /);
  assert.ok(!bodyMj.includes('\n'), 'Midjourney body prompt must be a clean single paragraph');

  const portraitStd = buildExternalCharacterPromptEn(ch, {
    format: 'standard',
    visualStyleGuide: 'Naturalistic Vietnamese family drama, 35mm cinematic lighting',
    part: 'portrait'
  });
  assert.match(portraitStd, /CLOSE-UP PORTRAIT reference sheet/i);
  assert.match(portraitStd, /85mm portrait lens/i);
  assert.match(portraitStd, /Aspect Ratio: 16:9/i);

  const portraitMj = buildExternalCharacterPromptEn(ch, {
    format: 'midjourney',
    visualStyleGuide: 'Naturalistic Vietnamese family drama, 35mm cinematic lighting',
    part: 'portrait'
  });
  assert.match(portraitMj, /CLOSE-UP PORTRAIT reference sheet/i);
  assert.match(portraitMj, /--ar 16:9 --style raw --no .*full body/i);
  assert.ok(!portraitMj.includes('\n'), 'Midjourney portrait prompt must be single-line');
});

test('buildExternalRenderPromptForFrame embeds full Character DNA + Location DNA without internal Reference Image boilerplate', () => {
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        visual_style_guide: 'Warm realistic Vietnamese family drama, 35mm film',
        cast_sheet: [
          {
            code: 'CHAR_01',
            name: 'Mẹ chồng',
            visual_dna_en: '55yo Vietnamese woman, neat bun, sharp gaze',
            default_outfit_en: 'dark green ao ba ba, jade bangle'
          },
          {
            code: 'CHAR_02',
            name: 'Con dâu',
            visual_dna_en: '28yo Vietnamese woman, low ponytail, calm oval face',
            default_outfit_en: 'cream linen shirt'
          }
        ],
        scene_bible: [
          {
            id: 'LOC_01',
            name_vi: 'Phòng ăn gia đình',
            setting_dna_en: 'Cozy Vietnamese dining room with dark teak table',
            lighting_time_en: 'Warm evening pendant light',
            key_props_en: 'market ledger notebook, smartphone',
            color_palette_en: 'warm amber, cream, deep green'
          }
        ]
      },
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            is_scene_anchor: true,
            camera_angle: 'medium_two_shot',
            location_id: 'LOC_01',
            characters_present: ['CHAR_01', 'CHAR_02'],
            spatial_blocking: 'CHAR_01 seated left tapping ledger, CHAR_02 seated right holding smartphone',
            base_prompt_en: 'Tense family dinner table conversation across wooden table'
          }
        ]
      }
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const frame = parsed.frames[0];
  const stdShot = buildExternalRenderPromptForFrame({
    frame,
    characters: [],
    castSheetFallback: parsed.castSheet ?? [],
    sceneBible: parsed.sceneBible ?? [],
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide,
    format: 'standard'
  });
  assert.deepEqual(stdShot.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.equal(stdShot.matchedLocation?.id, 'LOC_01');
  assert.match(stdShot.promptEn, /CHARACTERS IN FRAME/i);
  assert.match(stdShot.promptEn, /55yo Vietnamese woman, neat bun/);
  assert.match(stdShot.promptEn, /dark green ao ba ba/);
  assert.match(stdShot.promptEn, /28yo Vietnamese woman, low ponytail/);
  assert.match(stdShot.promptEn, /LOCKED ENVIRONMENT \(LOC_01/i);
  assert.match(stdShot.promptEn, /dark teak table/);
  assert.match(stdShot.promptEn, /Spatial Blocking/i);
  assert.match(stdShot.promptEn, /9:16/);
  assert.doesNotMatch(stdShot.promptEn, /Reference Image 1 =/i);

  const mjShot = buildExternalRenderPromptForFrame({
    frame,
    characters: [],
    castSheetFallback: parsed.castSheet ?? [],
    sceneBible: parsed.sceneBible ?? [],
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide,
    format: 'midjourney'
  });
  assert.match(mjShot.promptEn, /--ar 9:16 --style raw --no /);
  assert.match(mjShot.promptEn, /55yo Vietnamese woman/);
  assert.match(mjShot.promptEn, /dark teak table/);
  assert.doesNotMatch(mjShot.promptEn, /Reference Image 1 =/i);
  assert.ok(!mjShot.promptEn.includes('\n'), 'Midjourney shot prompt must be single-line');
});

test('buildFullExternalRenderPack outputs all 3 copy-ready parts (Characters, Locations, Shots)', () => {
  const chars = [
    makeChar({
      id: 'c1',
      code: 'CHAR_01',
      name: 'Mẹ chồng',
      visualDnaEn: '55yo Vietnamese woman, bun hair',
      defaultOutfitEn: 'dark green ao ba ba'
    }),
    makeChar({
      id: 'c2',
      code: 'CHAR_02',
      name: 'Con dâu',
      visualDnaEn: '28yo Vietnamese woman, low ponytail',
      defaultOutfitEn: 'cream linen shirt'
    })
  ];
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        visual_style_guide: 'Warm natural Vietnamese drama, 35mm',
        scene_bible: [
          {
            id: 'LOC_01',
            name_vi: 'Phòng ăn',
            setting_dna_en: 'Teak wood dining table in cozy home',
            lighting_time_en: 'Warm evening lamp'
          }
        ]
      },
      platform: {
        aspect_ratio: '9:16',
        cover_image: {
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          base_prompt_en: 'Dramatic confrontation over ledger at dining table'
        },
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            is_scene_anchor: true,
            location_id: 'LOC_01',
            characters_present: ['CHAR_01'],
            base_prompt_en: 'Close-up of CHAR_01 frowning over market ledger'
          }
        ]
      }
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const pack = buildFullExternalRenderPack({
    topicTitle: 'Mẹ chồng soi sổ đi chợ',
    frames: parsed.frames,
    characters: chars,
    castSheetFallback: parsed.castSheet ?? [],
    sceneBible: parsed.sceneBible ?? [],
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide,
    format: 'standard'
  });

  assert.equal(pack.characters.length, 2);
  assert.match(pack.characters[0].portraitPromptEn, /CLOSE-UP PORTRAIT reference sheet/i);
  assert.match(pack.characters[0].bodyPromptEn, /FULL-BODY turnaround reference sheet/i);
  assert.equal(pack.characters[0].promptEn, pack.characters[0].bodyPromptEn);
  assert.equal(pack.locations.length, 1);
  assert.equal(pack.shots.length, 2);
  assert.match(pack.fullText, /PHẦN 1: PROMPT 2 ẢNH CHUẨN NHÂN VẬT — CHÂN DUNG & CƠ THỂ/);
  assert.match(pack.fullText, /Phần A: ẢNH CHÂN DUNG/);
  assert.match(pack.fullText, /Phần B: ẢNH CƠ THỂ \/ TOÀN THÂN/);
  assert.match(pack.fullText, /PHẦN 2: BỐI CẢNH KHÓA ĐỒNG NHẤT/);
  assert.match(pack.fullText, /PHẦN 3: PROMPT TỪNG KHUNG HÌNH/);
  assert.match(pack.fullText, /CHAR_01 — Mẹ chồng/);
  assert.match(pack.fullText, /CHAR_02 — Con dâu/);
  assert.match(pack.fullText, /LOC_01 \(Phòng ăn\)/);
  assert.match(pack.fullText, /Mẹ chồng soi sổ đi chợ/);
});

test('buildShotContinuityPlan allocates Portrait + Full-Body dual sheets smartly within 4-ref budget', () => {
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ chồng' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'Con dâu' }),
    makeChar({ id: 'c3', code: 'CHAR_03', name: 'Chồng' })
  ];
  const portraitIds = new Set(['c1', 'c2', 'c3']);
  const bodyIds = new Set(['c1', 'c2', 'c3']);

  // Case 1: Anchor 1A with 2 characters -> fills all 4 slots (2 Body primary + 2 Portrait complementary)
  const wideAnchor = {
    id: 'scene-1-1a',
    kind: 'scene' as const,
    label: 'Cảnh 1 · Góc 1A',
    sceneNumber: 1,
    shotCode: '1A',
    cameraAngle: 'establishing_wide' as const,
    isSceneAnchor: true,
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    aspectRatio: '9:16' as const,
    basePromptEn: 'Wide dining room shot with both characters',
    cleanPrompt: 'Wide dining room shot with both characters',
    excludedFields: [],
    videoPrompt: null
  };
  const planWide2 = buildShotContinuityPlan({
    frame: wideAnchor,
    anchorFrame: wideAnchor,
    characters: chars,
    availableCharacterSheetIds: bodyIds,
    availablePortraitSheetIds: portraitIds,
    provider: 'gemini'
  });
  assert.equal(planWide2.activeReferences.length, 4);
  assert.deepEqual(
    planWide2.activeReferences.map((r) => `${r.code}:${r.sheetKind}`),
    ['CHAR_01:body', 'CHAR_02:body', 'CHAR_01:portrait', 'CHAR_02:portrait']
  );

  // Case 2: Close-up child shot 1B with 1 character + Anchor 1A -> Anchor + Portrait (primary) + Body (complementary)
  const closeupChild = createCustomAngleShotForScene({
    sceneNumber: 1,
    existingSceneFrames: [wideAnchor],
    cameraAngle: 'closeup_reaction',
    charactersPresent: ['CHAR_01'],
    aspectRatio: '9:16'
  });
  const planCloseup1 = buildShotContinuityPlan({
    frame: closeupChild,
    anchorFrame: wideAnchor,
    anchorAssetAvailable: true,
    characters: chars,
    availableCharacterSheetIds: bodyIds,
    availablePortraitSheetIds: portraitIds,
    provider: 'gemini'
  });
  assert.equal(planCloseup1.activeReferences.length, 3);
  assert.deepEqual(
    planCloseup1.activeReferences.map((r) => (r.role === 'scene_anchor' ? 'ANCHOR' : `${r.code}:${r.sheetKind}`)),
    ['ANCHOR', 'CHAR_01:portrait', 'CHAR_01:body']
  );
  assert.match(planCloseup1.finalPromptEn, /Portrait Reference Sheet \(3-angle close-up face\)/i);
  assert.match(planCloseup1.finalPromptEn, /Full-Body Reference Sheet \(3-angle head-to-toe\)/i);

  // Case 3: Child shot 1B with 3 characters + Anchor 1A -> 1 ref per character (never starves CHAR_03!)
  const ots3Chars = createCustomAngleShotForScene({
    sceneNumber: 1,
    existingSceneFrames: [wideAnchor],
    cameraAngle: 'over_the_shoulder',
    charactersPresent: ['CHAR_01', 'CHAR_02', 'CHAR_03'],
    aspectRatio: '9:16'
  });
  const planOts3 = buildShotContinuityPlan({
    frame: ots3Chars,
    anchorFrame: wideAnchor,
    anchorAssetAvailable: true,
    characters: chars,
    availableCharacterSheetIds: bodyIds,
    availablePortraitSheetIds: portraitIds,
    provider: 'gemini'
  });
  assert.equal(planOts3.activeReferences.length, 4);
  assert.deepEqual(
    planOts3.activeReferences.map((r) => (r.role === 'scene_anchor' ? 'ANCHOR' : `${r.code}:${r.sheetKind}`)),
    ['ANCHOR', 'CHAR_01:portrait', 'CHAR_02:portrait', 'CHAR_03:portrait']
  );
  assert.equal(planOts3.truncatedCharacterCodes.length, 0);
});

test('isGenericPlaceholderCharacterDna & resolveConcreteCharacterVisualSpec replace empty/placeholder DNA while preserving real custom DNA', () => {
  assert.equal(isGenericPlaceholderCharacterDna('', 'Mẹ chồng'), true);
  assert.equal(
    isGenericPlaceholderCharacterDna('Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh', 'Mẹ chồng'),
    true
  );
  assert.equal(isGenericPlaceholderCharacterDna('Mẹ chồng', 'Mẹ chồng'), true);
  assert.equal(
    isGenericPlaceholderCharacterDna(
      '55-year-old Vietnamese woman with silver-streaked low bun and sharp eyes',
      'Mẹ chồng'
    ),
    false
  );

  // Legacy placeholder character gets rich concrete appearance + outfit automatically
  const legacyChar = makeChar({
    id: 'c_legacy_mc',
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    visualDnaVi: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
    visualDnaEn: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
    defaultOutfitEn: ''
  });
  const spec = resolveConcreteCharacterVisualSpec(legacyChar);
  assert.equal(spec.isSynthesizedFallback, true);
  assert.match(spec.visualDnaEn, /Vietnamese woman/i);
  assert.match(spec.visualDnaEn, /hair|bun/i);
  assert.match(spec.defaultOutfitEn, /blouse|ao ba ba|trousers/i);

  // Portrait & Body prompts on legacy character NEVER output generic Vietnamese placeholder
  const portrait = buildCharacterPortraitPromptEn(legacyChar);
  const body = buildCharacterBodyTurnaroundPromptEn(legacyChar);
  assert.doesNotMatch(portrait, /xuất hiện trong kịch bản kênh/i);
  assert.doesNotMatch(body, /xuất hiện trong kịch bản kênh/i);
  assert.match(portrait, /Vietnamese woman/i);
  assert.match(portrait, /Visible Collar & Upper Outfit:/i);
  assert.match(body, /Locked Full-Body Wardrobe & Footwear/i);

  // Genuine user-written DNA is preserved 100% untouched
  const customChar = makeChar({
    id: 'c_custom',
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    visualDnaVi: 'Phụ nữ 62 tuổi tóc ngắn uốn xoăn đeo kính trắng',
    visualDnaEn: '62-year-old Vietnamese woman with short curly perm hair and white-framed glasses',
    defaultOutfitEn: 'maroon silk jacket and black trousers'
  });
  const customSpec = resolveConcreteCharacterVisualSpec(customChar);
  assert.equal(customSpec.isSynthesizedFallback, false);
  assert.equal(customSpec.visualDnaEn, customChar.visualDnaEn);
  assert.equal(customSpec.defaultOutfitEn, customChar.defaultOutfitEn);
});

test('extractAutoSyncCharactersFromOutputs upgrades legacy placeholder characters using storyboard prompts or concrete archetypes', () => {
  const legacyExisting: ChannelCharacter[] = [
    makeChar({
      id: 'char_auto_ch_char_01',
      code: 'CHAR_01',
      name: 'Mẹ chồng',
      visualDnaVi: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
      visualDnaEn: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
      defaultOutfitEn: ''
    }),
    makeChar({
      id: 'char_auto_ch_char_02',
      code: 'CHAR_02',
      name: 'Con dâu',
      visualDnaVi: 'Nhân vật Con dâu xuất hiện trong kịch bản kênh',
      visualDnaEn: 'Nhân vật Con dâu xuất hiện trong kịch bản kênh',
      defaultOutfitEn: ''
    })
  ];

  // Legacy 6a output: NO cast_sheet, only English scene_images describing the characters
  const legacyImageResult = {
    core: {
      visual_style_guide: 'Warm naturalistic Vietnamese family drama, 35mm'
    },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        {
          scene: 1,
          base_prompt_en:
            '58-year-old Vietnamese mother-in-law with gray bun wearing dark purple floral blouse inspecting a worn ledger while young daughter-in-law in cream linen shirt watches calmly'
        }
      ]
    }
  };

  const syncRes = extractAutoSyncCharactersFromOutputs({
    imageResult: legacyImageResult,
    scriptResult: null,
    existingCharacters: legacyExisting,
    channelId: 'ch_1',
    ownerId: 'local'
  });

  assert.equal(syncRes.enrichedCount, 2);
  assert.equal(syncRes.toUpsert.length, 2);
  const mc = syncRes.mergedCharacters.find((c) => c.code === 'CHAR_01')!;
  const cd = syncRes.mergedCharacters.find((c) => c.code === 'CHAR_02')!;
  assert.doesNotMatch(mc.visualDnaEn, /xuất hiện trong kịch bản kênh/i);
  assert.match(mc.visualDnaEn, /58-year-old Vietnamese mother-in-law|dark purple floral blouse/i);
  assert.ok(mc.defaultOutfitEn.length > 10, 'defaultOutfitEn should be populated');
  assert.doesNotMatch(cd.visualDnaEn, /xuất hiện trong kịch bản kênh/i);
  assert.match(cd.visualDnaEn, /daughter-in-law|Vietnamese woman/i);
});

test('legacy English 6a shot WITHOUT characters_present still matches Vietnamese characters via bilingual aliases and embeds CHARACTERS IN FRAME', () => {
  const chars = [
    makeChar({
      id: 'c1',
      code: 'CHAR_01',
      name: 'Mẹ chồng',
      visualDnaVi: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
      visualDnaEn: 'Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh',
      defaultOutfitEn: ''
    }),
    makeChar({
      id: 'c2',
      code: 'CHAR_02',
      name: 'Con dâu',
      visualDnaVi: 'Nhân vật Con dâu xuất hiện trong kịch bản kênh',
      visualDnaEn: 'Nhân vật Con dâu xuất hiện trong kịch bản kênh',
      defaultOutfitEn: ''
    })
  ];

  // Legacy 6a JSON: NO cast_sheet, NO characters_present, pure English base_prompt_en
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        visual_style_guide: 'Warm cinematic Vietnamese family drama'
      },
      platform: {
        aspect_ratio: '9:16',
        cover_image: {
          base_prompt_en:
            'Dramatic kitchen table confrontation between Vietnamese mother-in-law and daughter-in-law over a market notebook'
        },
        scene_images: [
          {
            scene: 1,
            base_prompt_en:
              'Close-up reaction of two women talking quietly at dinner table under warm evening light'
          }
        ]
      }
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const pack = buildFullExternalRenderPack({
    topicTitle: 'Mẹ chồng soi sổ đi chợ',
    frames: parsed.frames,
    characters: chars,
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide,
    format: 'standard'
  });

  // Part 1: Portrait & Body prompts have rich physical descriptions (not placeholder!)
  assert.doesNotMatch(pack.characters[0].portraitPromptEn, /xuất hiện trong kịch bản kênh/i);
  assert.match(pack.characters[0].portraitPromptEn, /56-year-old Vietnamese woman/i);
  assert.match(pack.characters[1].bodyPromptEn, /28-year-old Vietnamese woman/i);

  // Part 3: Cover matches BOTH via bilingual aliases ('mother-in-law' & 'daughter-in-law')
  const coverShot = pack.shots[0];
  assert.deepEqual(coverShot.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.match(coverShot.promptEn, /CHARACTERS IN FRAME/i);
  assert.match(coverShot.promptEn, /- CHAR_01:.*Vietnamese woman/i);
  assert.match(coverShot.promptEn, /- CHAR_02:.*Vietnamese woman/i);
  assert.doesNotMatch(coverShot.promptEn, /Mẹ chồng|Con dâu/);

  // Part 3: Scene 1 (generic "two women talking") falls back to locked cast instead of omitting CHARACTERS IN FRAME
  const scene1Shot = pack.shots[1];
  assert.deepEqual(scene1Shot.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.match(scene1Shot.promptEn, /CHARACTERS IN FRAME/i);
});

test('transliterateCharacterNamesToAscii handles đ/Đ, parenthetical short names, and prevents accented name deletion in blocking & motion prompts', () => {
  assert.equal(transliterateVietnameseToAscii('Đức Anh & Bà Hạnh'), 'Duc Anh & Ba Hanh');

  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_06', name: 'Bà Hạnh (Mẹ chồng)' }),
    makeChar({ id: 'c2', code: 'CHAR_03', name: 'Đức Anh' })
  ];

  const blocking = normalizeBlockingToEnglish(
    'Bà Hạnh (CHAR_06) centered solo, đứng bên trái nhìn Đức Anh',
    ['CHAR_06', 'CHAR_03'],
    chars
  );
  assert.match(blocking, /^Ba Hanh \(CHAR_06\) centered solo/);
  assert.doesNotMatch(blocking, /^\(CHAR_06\)/);
  assert.match(blocking, /Duc Anh/);

  const transliterated = transliterateCharacterNamesToAscii(
    'Slow push-in as Bà Hạnh firmly grips the ledger while Đức Anh steps back.',
    chars
  );
  assert.equal(
    transliterated,
    'Slow push-in as Ba Hanh firmly grips the ledger while Duc Anh steps back.'
  );
});

test('PHẦN 1 (CD Portrait) strips lower-body garments and below-chest accessories cleanly while PHẦN 1 (CT Full-Body) keeps them intact', () => {
  assert.equal(
    stripLowerBodyGarmentsForPortrait(
      'white collared blouse, dark navy trousers, beige skirt and leather loafers'
    ),
    'white collared blouse'
  );
  assert.equal(
    stripBelowChestAccessoriesForPortrait(
      'thin gold reading glasses, pearl stud earrings, brown leather shoulder bag, black belt'
    ),
    'thin gold reading glasses, pearl stud earrings'
  );

  const richChar = makeChar({
    id: 'c_rich',
    code: 'CHAR_01',
    name: 'Minh Anh',
    visualDnaEn: '28yo Vietnamese woman, sleek black low ponytail, calm oval face',
    defaultOutfitEn: 'ivory silk blouse with dark charcoal tailored trousers and black leather loafers',
    signaturePropsEn: 'pearl stud earrings, leather shoulder bag, thin black belt'
  });

  const portraitPrompt = buildCharacterPortraitPromptEn(richChar, { format: 'standard' });
  assert.match(portraitPrompt, /ivory silk blouse/i);
  assert.match(portraitPrompt, /pearl stud earrings/i);
  assert.doesNotMatch(portraitPrompt, /\btrousers\b|\bloafers\b|\bshoulder bag\b|\bbelt\b/i);
  assert.doesNotMatch(portraitPrompt, /with\s*,|,\s*,|,\s*\./);

  const bodyPrompt = buildCharacterBodyTurnaroundPromptEn(richChar);
  assert.match(bodyPrompt, /tailored trousers/i);
  assert.match(bodyPrompt, /leather loafers/i);
  assert.match(bodyPrompt, /leather shoulder bag/i);
});

test('Firestore rules & blueprint allow voiceAccentVi, voiceAccentEn, and voiceSeed on ChannelCharacter', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const fnMatch = rules.match(/function isValidChannelCharacter[\s\S]*?\n    \}/);
  assert.ok(fnMatch, 'Expected isValidChannelCharacter function in firestore.rules');
  const fnBody = fnMatch[0];
  assert.match(fnBody, /'voiceAccentVi'/);
  assert.match(fnBody, /'voiceAccentEn'/);
  assert.match(fnBody, /'voiceSeed'/);
  assert.match(fnBody, /isOptionalString\(data,\s*'voiceAccentVi',\s*200\)/);
  assert.match(fnBody, /isOptionalString\(data,\s*'voiceAccentEn',\s*300\)/);

  const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8')) as {
    entities: { ChannelCharacter: { properties: Record<string, { type: string; maxLength?: number }> } };
  };
  const props = blueprint.entities.ChannelCharacter.properties;
  assert.equal(props.voiceAccentVi?.type, 'string');
  assert.equal(props.voiceAccentVi?.maxLength, 200);
  assert.equal(props.voiceAccentEn?.type, 'string');
  assert.equal(props.voiceAccentEn?.maxLength, 300);
  assert.equal(props.voiceSeed?.type, 'number');
});

