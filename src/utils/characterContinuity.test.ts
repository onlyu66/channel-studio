import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelCharacter } from '../types/domain';
import {
  MAX_IMAGE_CONDITIONING_REFS,
  MAX_VIDEO_CONDITIONING_REFS,
  buildCharacterTurnaroundPromptEn,
  buildShotContinuityPlan,
  buildVideoContinuityPlan,
  createCustomAngleShotForScene,
  extractCastProposalsFromImageOutput,
  generateNextCharacterCode,
  groupFramesBySceneWithAnchors,
  isChildShotStaleAgainstAnchor,
  normalizeCharacterCode,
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

test('buildCharacterTurnaroundPromptEn produces zero-text 3-view studio sheet prompt', () => {
  const ch = makeChar({ id: 'c1', code: 'CHAR_01', name: 'Minh Anh', signaturePropsEn: 'silver wristwatch' });
  const prompt = buildCharacterTurnaroundPromptEn(ch, 'Warm documentary film grading');
  assert.match(prompt, /3 consistent angles/i);
  assert.match(prompt, /zero text/i);
  assert.match(prompt, /CHAR_01/);
  assert.match(prompt, /silver wristwatch/);
  assert.match(prompt, /Warm documentary film grading/);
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

