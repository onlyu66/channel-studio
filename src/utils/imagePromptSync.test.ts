import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentOutput, ChannelCharacter } from '../types/domain';
import {
  buildCleanFrameJsonFromChannelOutputs,
  mapCleanFrameToChannelSlotKey,
  parseStoryboardJson,
  resolveLatestOrActiveAgentOutput,
  syncImageAndVideoStoryboards
} from './cleanFrameStoryboard';
import { buildPromptPack } from './contextBuilder';
import {
  buildEffectiveCharacterPoolForStoryboard,
  buildExternalCharacterPromptEn,
  buildExternalRenderPromptForFrame,
  buildFullExternalRenderPack,
  buildShotContinuityPlan,
  extractAutoSyncCharactersFromOutputs,
  extractCastProposalsFromImageOutput,
  resolveDisplayedStoryboardCast
} from './characterContinuity';
import { hasVietnameseText } from './imagePromptQuality';

function makeAgentOutput(overrides: Partial<AgentOutput>): AgentOutput {
  return {
    id: overrides.id || 'out_1',
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'item1',
    agentId: 'image_gen',
    version: 1,
    status: 'draft',
    inherited: false,
    notes: '',
    createdAt: '2026-11-27T01:00:00.000Z',
    approvedAt: null,
    result: {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    ...overrides
  };
}

function makeChannelChar(overrides: Partial<ChannelCharacter>): ChannelCharacter {
  return {
    id: overrides.id || 'char_1',
    ownerId: 'u1',
    channelId: 'ch1',
    code: overrides.code || 'CHAR_01',
    name: overrides.name || 'Chị Lan',
    roleVi: overrides.roleVi || 'Nhân vật chính',
    visualDnaVi: overrides.visualDnaVi || 'Phụ nữ 32 tuổi tóc ngang vai',
    visualDnaEn:
      overrides.visualDnaEn || '32-year-old Vietnamese woman with shoulder-length dark hair',
    defaultOutfitEn: overrides.defaultOutfitEn || 'emerald silk midi dress',
    isLocked: true,
    createdAt: '2026-11-20T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    ...overrides
  };
}

test('resolveLatestOrActiveAgentOutput picks active version on same agent and highest version otherwise (never stale v1)', () => {
  const v1 = makeAgentOutput({
    id: 'img_v1',
    version: 1,
    createdAt: '2026-11-27T01:00:00.000Z',
    result: {
      core: { visual_style_guide: 'OLD V1 STYLE' },
      platform: { aspect_ratio: '9:16', scene_images: [{ scene: 1, base_prompt_en: 'Old coffee shop v1' }] },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const v2 = makeAgentOutput({
    id: 'img_v2',
    version: 2,
    createdAt: '2026-11-27T02:00:00.000Z',
    result: {
      core: { visual_style_guide: 'NEW V2 STYLE' },
      platform: { aspect_ratio: '9:16', scene_images: [{ scene: 1, base_prompt_en: 'New mechanic garage v2' }] },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });

  // Unsorted array [v1, v2] on another active step -> MUST return v2 (latest), NOT v1
  const resolvedLatest = resolveLatestOrActiveAgentOutput({
    allItemOutputs: [v1, v2],
    agentId: 'image_gen',
    activeAgentId: 'video_gen',
    activeOutput: null
  });
  assert.equal(resolvedLatest?.id, 'img_v2');

  // When user explicitly selects v1 in the Agent 6a step -> MUST return v1 so studio matches displayed version
  const resolvedSelectedV1 = resolveLatestOrActiveAgentOutput({
    allItemOutputs: [v1, v2],
    agentId: 'image_gen',
    activeAgentId: 'image_gen',
    activeOutput: v1
  });
  assert.equal(resolvedSelectedV1?.id, 'img_v1');

  // When user views v2 in Agent 6a -> MUST return v2
  const resolvedSelectedV2 = resolveLatestOrActiveAgentOutput({
    allItemOutputs: [v1, v2],
    agentId: 'image_gen',
    activeAgentId: 'image_gen',
    activeOutput: v2
  });
  assert.equal(resolvedSelectedV2?.id, 'img_v2');
});

test('buildPromptPack matches Agent 6a multi-angle scene_images 1-to-1 without dropping child shots or fabricating fake scenes', () => {
  const imageGenResult = {
    core: {
      visual_style_guide: 'Crisp documentary workshop photography, 35mm lens',
      character_consistency_notes: 'Consistent navy jumpsuit'
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        base_prompt_en: 'Hero vertical portrait of mechanic inspecting motorbike engine under warm shop lamp',
        overlay_text_vi: 'LỖI XE MÁY HAY GẶP',
        text_position: 'top_safe'
      },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'establishing_wide',
          base_prompt_en: 'Wide establishing shot of busy Hanoi motorbike repair shop at morning'
        },
        {
          scene: 1,
          shot_code: '1B',
          is_scene_anchor: false,
          camera_angle: 'closeup_reaction',
          base_prompt_en: 'Tight close-up of mechanic inspecting worn spark plug with caliper'
        },
        {
          scene: 2,
          shot_code: '2A',
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          base_prompt_en: 'Medium two-shot of mechanic explaining oil filter wear to customer'
        },
        {
          scene: 2,
          shot_code: '2B',
          is_scene_anchor: false,
          camera_angle: 'over_the_shoulder',
          base_prompt_en: 'Over-the-shoulder view of customer nodding while holding clean spare filter'
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const pack = buildPromptPack({ imageGenResult, videoGenResult: null, defaultAspectRatio: '9:16' });
  const imageItems = pack.items.filter((i) => i.kind === 'image');

  assert.deepEqual(
    imageItems.map((i) => i.slotKey),
    [
      'cover_image',
      'scene_1_image',
      'scene_1_shot_1b_image',
      'scene_2_image',
      'scene_2_shot_2b_image'
    ]
  );

  // Must match CleanFrame parsed slotKeys 1-to-1
  const autoJson = buildCleanFrameJsonFromChannelOutputs({ result: imageGenResult }, null);
  const synced = syncImageAndVideoStoryboards(autoJson.rawImageJson, autoJson.rawVideoJson);
  assert.deepEqual(
    synced.frames.map((f) => mapCleanFrameToChannelSlotKey(f)),
    imageItems.map((i) => i.slotKey)
  );

  // Verify exact prompts preserved (1B not dropped, 2A not duplicated as Scene 3, no fake Scene 3/4)
  assert.match(imageItems[2].basePromptEn, /worn spark plug/);
  assert.match(imageItems[4].basePromptEn, /clean spare filter/);
  assert.equal(imageItems.some((i) => /cinematic B-roll illustration/i.test(i.basePromptEn)), false);

  // Single-scene Agent 6a output must NOT fabricate fake Scene 2 or Scene 3
  const singleScenePack = buildPromptPack({
    imageGenResult: {
      core: {},
      platform: {
        aspect_ratio: '1:1',
        cover_image: { base_prompt_en: 'Minimalist ceramic teapot on slate table' },
        scene_images: [{ scene: 1, base_prompt_en: 'Close-up pouring green tea into cup' }]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const singleImages = singleScenePack.items.filter((i) => i.kind === 'image');
  assert.deepEqual(
    singleImages.map((i) => i.slotKey),
    ['cover_image', 'scene_1_image']
  );
});

test('Agent 6a cast_sheet overrides conflicting Channel Bible code (CHAR_01 name mismatch) and respects explicit empty characters_present: []', () => {
  const oldChannelLan = makeChannelChar({
    id: 'ch_lan',
    code: 'CHAR_01',
    name: 'Chị Lan',
    visualDnaEn: '32-year-old Vietnamese woman with long wavy hair',
    defaultOutfitEn: 'emerald silk midi dress'
  });

  const agent6aJson = JSON.stringify({
    core: {
      visual_style_guide: 'Gritty realistic workshop documentary, natural morning sunlight',
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Anh Hùng',
          role_vi: 'Thợ sửa xe',
          visual_dna_vi: 'Nam 35 tuổi tóc húi cua, mặt góc cạnh',
          visual_dna_en: '35-year-old Vietnamese male mechanic with short buzz cut and square jaw',
          default_outfit_en: 'navy mechanic jumpsuit with oil stains',
          signature_props_en: 'chrome wrench'
        }
      ],
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Tiệm sửa xe máy',
          setting_dna_en: 'Open-front Hanoi motorbike workshop with metal tool pegboard and hydraulic lift',
          lighting_time_en: 'Crisp 8am side daylight from open garage shutter'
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
          characters_present: ['CHAR_01'],
          base_prompt_en: 'Medium shot of CHAR_01 tightening engine bolts on a red scooter'
        },
        {
          scene: 2,
          shot_code: '2A',
          is_scene_anchor: true,
          camera_angle: 'insert_detail',
          location_id: 'LOC_01',
          characters_present: [],
          base_prompt_en: 'Macro close-up of a worn metal brake disc resting on the workbench'
        }
      ]
    }
  });

  const parsed = parseStoryboardJson(agent6aJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.hasAuthoritativeCastSheet, true);
  assert.deepEqual(parsed.frames[1].charactersPresent, []);

  // Scene 1 MUST embed Anh Hùng (mechanic in navy jumpsuit), NEVER Chị Lan (emerald silk dress)
  const pack = buildFullExternalRenderPack({
    topicTitle: 'Bảo dưỡng xe máy',
    frames: parsed.frames,
    characters: [oldChannelLan],
    castSheetFallback: parsed.castSheet ?? [],
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    sceneBible: parsed.sceneBible ?? [],
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide,
    format: 'standard'
  });

  const shot1 = pack.shots[0];
  assert.deepEqual(shot1.matchedCharacterCodes, ['CHAR_01']);
  assert.match(shot1.promptEn, /35-year-old Vietnamese male mechanic/);
  assert.match(shot1.promptEn, /navy mechanic jumpsuit/);
  assert.doesNotMatch(shot1.promptEn, /emerald silk midi dress|32-year-old Vietnamese woman/);

  // Scene 2 explicitly has characters_present: [] -> MUST NOT inject Chị Lan or Anh Hùng!
  const shot2 = pack.shots[1];
  assert.deepEqual(shot2.matchedCharacterCodes, []);
  assert.doesNotMatch(shot2.promptEn, /CHARACTERS IN FRAME/i);

  // buildShotContinuityPlan must ALSO match Anh Hùng on Scene 1 and 0 chars on Scene 2
  const plan1 = buildShotContinuityPlan({
    frame: parsed.frames[0],
    characters: [oldChannelLan],
    castSheetFallback: parsed.castSheet ?? [],
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    sceneBible: parsed.sceneBible ?? [],
    availableCharacterSheetIds: new Set(['ch_lan']),
    provider: 'gemini',
    visualStyleGuide: parsed.visualStyleGuide
  });
  assert.match(plan1.finalPromptEn, /35-year-old Vietnamese male mechanic/);
  assert.doesNotMatch(plan1.finalPromptEn, /emerald silk midi dress/);
  // Must NOT mistakenly attach Chị Lan's reference sheet to Anh Hùng!
  assert.equal(plan1.activeReferences.length, 0);

  const plan2 = buildShotContinuityPlan({
    frame: parsed.frames[1],
    characters: [oldChannelLan],
    castSheetFallback: parsed.castSheet ?? [],
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    sceneBible: parsed.sceneBible ?? [],
    availableCharacterSheetIds: new Set(['ch_lan']),
    provider: 'gemini',
    visualStyleGuide: parsed.visualStyleGuide
  });
  assert.deepEqual(plan2.matchedCharacterCodes, []);
});

test('Explicit empty cast_sheet: [] (faceless video) never pulls unrelated locked Channel Bible characters', () => {
  const lockedChannelChar = makeChannelChar({ id: 'c1', code: 'CHAR_01', name: 'MC Linh' });
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        visual_style_guide: 'Minimalist studio product photography',
        cast_sheet: [],
        scene_bible: [
          {
            location_id: 'LOC_01',
            name_vi: 'Bàn đá cẩm thạch',
            description_en: 'Clean white marble tabletop with matte ceramic studio backdrop',
            lighting_en: 'Soft diffused overhead softbox light'
          }
        ]
      },
      platform: {
        aspect_ratio: '9:16',
        cover_image: {
          base_prompt_en: ''
        },
        scene_images: [
          {
            scene_number: 1,
            location_id: 'LOC_01',
            prompt_en: 'Macro studio shot of a matte black espresso kettle steaming gently on marble'
          }
        ]
      }
    })
  );

  // Empty cover_image must NOT wipe out valid scene_images; scene_bible aliases must parse cleanly
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.frames.length, 1);
  assert.equal(parsed.sceneBible?.[0]?.id, 'LOC_01');
  assert.match(parsed.sceneBible?.[0]?.settingDnaEn || '', /white marble tabletop/);

  const pack = buildFullExternalRenderPack({
    topicTitle: 'Review ấm pha cà phê',
    frames: parsed.frames,
    characters: [lockedChannelChar],
    castSheetFallback: parsed.castSheet ?? [],
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    sceneBible: parsed.sceneBible ?? [],
    aspectRatio: '9:16',
    visualStyleGuide: parsed.visualStyleGuide
  });
  assert.equal(pack.characters.length, 0);
  assert.deepEqual(pack.shots[0].matchedCharacterCodes, []);
  assert.match(pack.shots[0].promptEn, /matte black espresso kettle/);
});

test('Agent 6a base_prompt_en with Vietnamese cultural nouns is preserved cleanly without wiping action or leaking diacritics', () => {
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        visual_style_guide: 'Warm poetic cinema grade, 50mm lens',
        cast_sheet: []
      },
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            characters_present: [],
            base_prompt_en:
              'Medium cinematic shot of a graceful woman wearing a silk áo dài walking beside Hồ Hoàn Kiếm holding a warm bowl of phở bò at sunrise in Hà Nội.'
          }
        ]
      }
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const shot = buildExternalRenderPromptForFrame({
    frame: parsed.frames[0],
    characters: [],
    hasAuthoritativeCastSheet: true,
    format: 'standard'
  });

  assert.equal(hasVietnameseText(shot.promptEn), false, `Must have zero Vietnamese diacritics: ${shot.promptEn}`);
  assert.match(shot.promptEn, /silk ao dai/i);
  assert.match(shot.promptEn, /Hoan Kiem Lake/i);
  assert.match(shot.promptEn, /beef pho/i);
  assert.match(shot.promptEn, /Hanoi/i);
});

test('Agent 6a output with cover_image/scene_images placed inside core (or cast_sheet inside platform) still syncs 1-to-1 into CleanFrame and Prompt Pack', () => {
  const misplacedOutput = {
    core: {
      aspect_ratio: '9:16',
      cover_image: {
        characters_present: ['CHAR_01'],
        base_prompt_en: 'Hero portrait of CHAR_01 holding a chrome wrench beside a motorcycle engine.'
      },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          characters_present: ['CHAR_01'],
          base_prompt_en: 'Wide shot of CHAR_01 crouching beside a parked motorcycle inside a sunlit workshop.'
        },
        {
          scene: 1,
          shot_code: '1B',
          characters_present: [],
          base_prompt_en: 'Macro close-up of an iridium spark plug resting on a brushed steel bench.'
        }
      ]
    },
    platform: {
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Anh Hùng',
          visual_dna_en: '35-year-old Vietnamese male mechanic with short cropped hair',
          default_outfit_en: 'navy mechanic jumpsuit'
        }
      ],
      scene_bible: [
        {
          id: 'LOC_01',
          location_name: 'Xưởng sửa xe',
          setting_dna_en: 'Sunlit Vietnamese motorcycle workshop with steel tool pegboard'
        }
      ]
    }
  };

  const bridged = buildCleanFrameJsonFromChannelOutputs({ result: misplacedOutput as any }, null);
  const parsed = parseStoryboardJson(bridged.rawImageJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.frames.length, 3);
  assert.equal(parsed.castSheet?.length, 1);
  assert.equal(parsed.castSheet?.[0].name, 'Anh Hùng');
  assert.equal(parsed.sceneBible?.length, 1);

  const pack = buildPromptPack({
    imageGenResult: misplacedOutput as any,
    defaultAspectRatio: '9:16'
  });
  const imageItems = pack.items.filter((i) => i.kind === 'image');
  assert.deepEqual(
    imageItems.map((i) => i.slotKey),
    ['cover_image', 'scene_1_image', 'scene_1_shot_1b_image']
  );
  assert.match(imageItems[0].basePromptEn, /chrome wrench/);
  assert.match(imageItems[2].basePromptEn, /iridium spark plug/);
});

test('Dàn nhân vật khóa đồng nhất updates auto-synced character DNA, outfit, and Prompt CD/CT from new Agent 6a v2 cast_sheet (not stuck on v1)', () => {
  // Existing auto-synced character from Agent 6a v1 (no uploaded portrait/body reference sheet yet)
  const v1SavedChar = makeChannelChar({
    id: 'char_auto_ch1_char_01',
    code: 'CHAR_01',
    name: 'Bà Lan',
    visualDnaVi: 'Phụ nữ 55 tuổi, mặc áo bà ba xanh',
    visualDnaEn: '55-year-old Vietnamese woman with short black hair',
    defaultOutfitEn: 'emerald green ao ba ba',
    portraitSheetLocalKey: null,
    referenceSheetLocalKey: null
  });

  // Agent 6a v2 updates Bà Lan with red velvet ao dai, glasses, age 64
  const v2ImageResult = {
    core: {
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Bà Lan (Mẹ chồng)',
          role_vi: 'Mẹ chồng nghiêm khắc',
          visual_dna_vi: 'Phụ nữ 64 tuổi, đeo kính đồi mồi, tóc bạc búi cao',
          visual_dna_en: '64-year-old Vietnamese woman wearing tortoiseshell glasses with neat silver bun',
          default_outfit_en: 'deep burgundy velvet ao dai with pearl brooch'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        {
          scene: 1,
          characters_present: ['CHAR_01'],
          base_prompt_en: 'Medium portrait of CHAR_01 seated at a carved rosewood tea table.'
        }
      ]
    }
  };

  // 1. Auto-sync upgrades auto-synced character (no locked photo) to v2 DNA & outfit
  const syncedChars = extractAutoSyncCharactersFromOutputs({
    imageResult: v2ImageResult as any,
    existingCharacters: [v1SavedChar],
    channelId: 'ch1',
    ownerId: 'u1'
  });
  assert.equal(syncedChars.mergedCharacters.length, 1);
  assert.equal(syncedChars.mergedCharacters[0].name, 'Bà Lan (Mẹ chồng)');
  assert.match(syncedChars.mergedCharacters[0].visualDnaEn, /tortoiseshell glasses/);
  assert.match(syncedChars.mergedCharacters[0].defaultOutfitEn, /burgundy velvet ao dai/);

  // 2. Storyboard pool + displayed cast bar + Prompt CD/CT immediately reflect v2 even BEFORE async save completes
  const bridged = buildCleanFrameJsonFromChannelOutputs({ result: v2ImageResult as any }, null);
  const parsed = parseStoryboardJson(bridged.rawImageJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const { pool } = buildEffectiveCharacterPoolForStoryboard({
    characters: [v1SavedChar],
    castSheetFallback: parsed.castSheet,
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet
  });
  const displayed = resolveDisplayedStoryboardCast({
    storyboardCharacterPool: pool,
    castSheetFallback: parsed.castSheet,
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    frames: parsed.frames
  });

  assert.equal(displayed.length, 1);
  assert.equal(displayed[0].code, 'CHAR_01');
  assert.equal(displayed[0].name, 'Bà Lan (Mẹ chồng)');
  assert.match(displayed[0].visualDnaEn, /tortoiseshell glasses/);
  assert.match(displayed[0].defaultOutfitEn, /burgundy velvet ao dai/);

  const portraitPrompt = buildExternalCharacterPromptEn(displayed[0], { part: 'portrait' });
  const bodyPrompt = buildExternalCharacterPromptEn(displayed[0], { part: 'body' });
  assert.match(portraitPrompt, /tortoiseshell glasses/i);
  assert.match(bodyPrompt, /burgundy velvet ao dai/i);
  assert.doesNotMatch(bodyPrompt, /emerald green ao ba ba/i);
});

test('cast_sheet with alias keys (character_sheet / object map / character_code / wardrobe_en) syncs cleanly into Dàn nhân vật khóa đồng nhất', () => {
  const aliasMapResult = {
    core: {
      character_sheet: {
        CHAR_01: {
          character_name: 'Thầy Minh',
          role: 'Giảng viên vật lý',
          appearance_en: '42-year-old Vietnamese male professor with rimless glasses',
          wardrobe_en: 'charcoal tweed blazer over pale blue dress shirt'
        },
        CHAR_02: {
          character_name: 'Bạn Linh',
          appearance_en: '21-year-old Vietnamese university student with shoulder-length hair',
          outfit_en: 'white cotton cardigan over denim jeans'
        }
      }
    },
    platform: {
      aspect_ratio: '16:9',
      scene_images: [
        {
          scene: 1,
          characters_present: ['CHAR_01', 'CHAR_02'],
          base_prompt_en: 'Classroom medium two-shot of CHAR_01 explaining a chalkboard diagram to CHAR_02.'
        }
      ]
    }
  };

  const bridged = buildCleanFrameJsonFromChannelOutputs({ result: aliasMapResult as any }, null);
  const parsed = parseStoryboardJson(bridged.rawImageJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.hasAuthoritativeCastSheet, true);
  assert.equal(parsed.castSheet?.length, 2);

  const unrelatedOldChar = makeChannelChar({
    id: 'old_ch_1',
    code: 'CHAR_01',
    name: 'Cô Mai (Kênh cũ)',
    visualDnaEn: 'Old channel host'
  });

  const { pool } = buildEffectiveCharacterPoolForStoryboard({
    characters: [unrelatedOldChar],
    castSheetFallback: parsed.castSheet,
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet
  });
  const displayed = resolveDisplayedStoryboardCast({
    storyboardCharacterPool: pool,
    castSheetFallback: parsed.castSheet,
    hasAuthoritativeCastSheet: parsed.hasAuthoritativeCastSheet,
    frames: parsed.frames
  });

  assert.deepEqual(
    displayed.map((c) => `${c.code}:${c.name}`),
    ['CHAR_01:Thầy Minh', 'CHAR_02:Bạn Linh']
  );
  assert.match(displayed[0].defaultOutfitEn, /charcoal tweed blazer/);
  assert.match(displayed[1].defaultOutfitEn, /white cotton cardigan/);
});

test('Legacy Agent 6a output without cast_sheet scopes Dàn nhân vật khóa đồng nhất to consistency notes / characters_present (never leaking unrelated old channel characters)', () => {
  const oldUnrelatedChar = makeChannelChar({
    id: 'old_1',
    code: 'CHAR_01',
    name: 'Bà Tư (Video cũ)',
    visualDnaEn: '65yo grandmother'
  });
  const oldUnrelatedChar2 = makeChannelChar({
    id: 'old_2',
    code: 'CHAR_02',
    name: 'Chú Sáu (Video cũ)',
    visualDnaEn: '60yo grandfather'
  });

  const legacyParsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        character_consistency_notes:
          'CHAR_01 (Anh Khoa): 30yo Vietnamese coffee roaster wearing dark denim apron. CHAR_02 (Bé Na): 6yo girl in yellow sundress.'
      },
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            characters_present: ['CHAR_01', 'CHAR_02'],
            base_prompt_en: 'Warm cafe interior with CHAR_01 handing a pastry to CHAR_02.'
          }
        ]
      }
    })
  );
  assert.equal(legacyParsed.ok, true);
  if (!legacyParsed.ok) return;
  assert.equal(Boolean(legacyParsed.hasAuthoritativeCastSheet), false);

  const displayed = resolveDisplayedStoryboardCast({
    storyboardCharacterPool: [oldUnrelatedChar, oldUnrelatedChar2],
    castSheetFallback: [],
    hasAuthoritativeCastSheet: false,
    characterConsistencyNotes: legacyParsed.characterConsistencyNotes,
    frames: legacyParsed.frames
  });

  assert.deepEqual(
    displayed.map((c) => `${c.code}:${c.name}`),
    ['CHAR_01:Anh Khoa', 'CHAR_02:Bé Na']
  );
  assert.equal(displayed.some((c) => /Bà Tư|Chú Sáu/.test(c.name)), false);
});

test('Authoritative Agent 6a cast_sheet prevents extra Agent 4 speakers from polluting auto-sync, and proposals respect name compatibility', () => {
  const imageResult = {
    core: {
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Anh Hùng',
          visual_dna_en: '35yo Vietnamese male mechanic',
          default_outfit_en: 'navy mechanic jumpsuit'
        }
      ]
    }
  };
  const scriptResult = {
    platform: {
      dialogue_lines: [
        { speaker_code: 'CHAR_01', speaker_name: 'Anh Hùng', line_vi: 'Hôm nay kiểm tra bugi.' },
        { speaker_code: 'CHAR_02', speaker_name: 'Khách hàng ngoài khung hình', line_vi: 'Cảm ơn anh!' }
      ]
    }
  };

  const conflictingExisting = makeChannelChar({
    id: 'ch_existing_lan',
    code: 'CHAR_01',
    name: 'Chị Lan',
    visualDnaEn: '28yo woman'
  });

  const autoSync = extractAutoSyncCharactersFromOutputs({
    imageResult: imageResult as any,
    scriptResult: scriptResult as any,
    existingCharacters: [conflictingExisting],
    channelId: 'ch1',
    ownerId: 'u1'
  });

  // Must NOT add Khách hàng ngoài khung hình when Agent 6a already has authoritative cast_sheet
  assert.equal(
    autoSync.mergedCharacters.some((c) => /Khách hàng/.test(c.name)),
    false
  );

  // Proposal matching must NOT confuse CHAR_01 Chị Lan with CHAR_01 Anh Hùng
  const proposals = extractCastProposalsFromImageOutput(imageResult as any, [conflictingExisting]);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].name, 'Anh Hùng');
  assert.equal(proposals[0].isNewProposal, true);
  assert.equal(proposals[0].matchedCharacterId, null);
});

test('User editing a character AFTER Agent 6a render propagates to cast bar, Prompt CD/CT, frame continuity prompts, and external pack without being reverted', () => {
  const imageOutputCreatedAt = '2026-11-27T02:00:00.000Z';
  const imageOut = makeAgentOutput({
    id: 'out_6a_edit',
    version: 1,
    createdAt: imageOutputCreatedAt,
    result: {
      core: {
        visual_style_guide: 'Warm natural Vietnamese cinema lighting',
        cast_sheet: [
          {
            code: 'CHAR_01',
            name: 'Bà Lan',
            role_vi: 'Mẹ chồng',
            visual_dna_vi: 'Nữ 55 tuổi, tóc búi thấp',
            visual_dna_en: '55yo Vietnamese woman, low gray-streaked bun hair',
            default_outfit_en: 'emerald green ao ba ba',
            signature_props_en: 'jade bangle'
          }
        ],
        scene_bible: [
          {
            id: 'LOC_01',
            name_vi: 'Phòng khách',
            setting_dna_en: 'Warm Vietnamese living room with wooden tea table',
            lighting_time_en: 'Soft morning window light'
          }
        ]
      },
      platform: {
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            is_scene_anchor: true,
            location_id: 'LOC_01',
            characters_present: ['CHAR_01'],
            base_prompt_en: 'CHAR_01 stands beside the wooden tea table smiling gently'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });

  // User edits CHAR_01 at T2 > T1 (renames, changes role, DNA, outfit, props, negative traits) without locking photos yet
  const editedChar = makeChannelChar({
    id: 'char_auto_ch1_char_01',
    code: 'CHAR_01',
    name: 'Cô Hoa (Đã sửa)',
    roleVi: 'Chủ tiệm hoa',
    visualDnaVi: 'Phụ nữ Việt Nam 42 tuổi, tóc ngang vai uốn sóng, đeo kính tròn',
    visualDnaEn: '42yo Vietnamese woman, shoulder-length wavy chestnut hair, round gold glasses',
    defaultOutfitEn: 'mustard yellow linen dress with white lace collar',
    signaturePropsEn: 'woven bamboo flower basket',
    negativeTraitsEn: 'no bun hair, no emerald ao ba ba',
    portraitSheetLocalKey: null,
    referenceSheetLocalKey: null,
    createdAt: imageOutputCreatedAt,
    updatedAt: '2026-11-27T02:05:00.000Z'
  });

  const built = buildCleanFrameJsonFromChannelOutputs(imageOut, null);
  const synced = syncImageAndVideoStoryboards(built.rawImageJson, built.rawVideoJson);
  const castSheet = synced.imageStatus.ok ? synced.imageStatus.castSheet ?? [] : [];
  const hasAuth = synced.imageStatus.ok ? Boolean(synced.imageStatus.hasAuthoritativeCastSheet) : false;

  // 1. Auto-sync must NOT overwrite user-edited character or spawn a duplicate Bà Lan
  const autoSync = extractAutoSyncCharactersFromOutputs({
    imageResult: imageOut.result as unknown as Record<string, unknown>,
    existingCharacters: [editedChar],
    channelId: 'ch1',
    ownerId: 'u1',
    imageOutputUpdatedAt: imageOutputCreatedAt
  });
  assert.equal(autoSync.toUpsert.length, 0);
  assert.equal(autoSync.mergedCharacters.length, 1);
  assert.equal(autoSync.mergedCharacters[0].name, 'Cô Hoa (Đã sửa)');
  assert.equal(autoSync.mergedCharacters[0].defaultOutfitEn, 'mustard yellow linen dress with white lace collar');

  // 2. Storyboard pool & displayed cast bar must show the user's edited character
  const { pool } = buildEffectiveCharacterPoolForStoryboard({
    characters: autoSync.mergedCharacters,
    castSheetFallback: castSheet,
    hasAuthoritativeCastSheet: hasAuth,
    imageOutputUpdatedAt: imageOutputCreatedAt
  });
  const displayed = resolveDisplayedStoryboardCast({
    storyboardCharacterPool: pool,
    castSheetFallback: castSheet,
    hasAuthoritativeCastSheet: hasAuth,
    frames: synced.frames,
    imageOutputUpdatedAt: imageOutputCreatedAt
  });
  assert.equal(displayed.length, 1);
  assert.equal(displayed[0].name, 'Cô Hoa (Đã sửa)');
  assert.equal(displayed[0].roleVi, 'Chủ tiệm hoa');
  assert.match(displayed[0].defaultOutfitEn, /mustard yellow linen dress/i);
  assert.doesNotMatch(displayed[0].defaultOutfitEn, /emerald green/i);

  // 3. Prompt CD & Prompt CT must reflect the edited DNA, outfit, props, and negative traits
  const portraitPrompt = buildExternalCharacterPromptEn(displayed[0], { format: 'standard', part: 'portrait' });
  const bodyPrompt = buildExternalCharacterPromptEn(displayed[0], { format: 'standard', part: 'body' });
  assert.match(portraitPrompt, /wavy chestnut hair/i);
  assert.match(bodyPrompt, /mustard yellow linen dress/i);
  assert.match(bodyPrompt, /woven bamboo flower basket/i);
  assert.doesNotMatch(bodyPrompt, /emerald green/i);

  // 4. In-app continuity prompt must embed updated DNA, outfit, props, AND negativeTraitsEn
  const plan = buildShotContinuityPlan({
    frame: synced.frames[0],
    characters: autoSync.mergedCharacters,
    castSheetFallback: castSheet,
    hasAuthoritativeCastSheet: hasAuth,
    imageOutputUpdatedAt: imageOutputCreatedAt,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible ?? [] : [],
    availableCharacterSheetIds: new Set<string>(),
    provider: 'free-horde'
  });
  assert.match(plan.textDnaFallbackPromptEn, /wavy chestnut hair/i);
  assert.match(plan.textDnaFallbackPromptEn, /mustard yellow linen dress/i);
  assert.match(plan.textDnaFallbackPromptEn, /woven bamboo flower basket/i);
  assert.match(plan.textDnaFallbackPromptEn, /no bun hair/i);
  assert.doesNotMatch(plan.textDnaFallbackPromptEn, /emerald green/i);

  // 5. External render pack must reflect edited character in both Part 1 and Part 3
  const pack = buildFullExternalRenderPack({
    topicTitle: 'Edit Propagation Test',
    frames: synced.frames,
    characters: autoSync.mergedCharacters,
    castSheetFallback: castSheet,
    hasAuthoritativeCastSheet: hasAuth,
    imageOutputUpdatedAt: imageOutputCreatedAt,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible ?? [] : [],
    aspectRatio: '9:16',
    format: 'standard'
  });
  assert.equal(pack.characters.length, 1);
  assert.equal(pack.characters[0].name, 'Cô Hoa (Đã sửa)');
  assert.match(pack.fullText, /mustard yellow linen dress/i);
  assert.doesNotMatch(pack.fullText, /emerald green/i);

  // 6. Cast proposals must recognize edited CHAR_01 as already matched (no ghost proposal)
  const proposals = extractCastProposalsFromImageOutput(
    imageOut.result as unknown as Record<string, unknown>,
    [editedChar],
    imageOutputCreatedAt
  );
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].isNewProposal, false);
  assert.equal(proposals[0].matchedCharacterId, editedChar.id);
});

test('Legacy Agent 6a without cast_sheet preserves user-edited character name and DNA over old character_consistency_notes', () => {
  const imageOutputCreatedAt = '2026-11-27T02:00:00.000Z';
  const editedChar = makeChannelChar({
    id: 'ch_legacy_edited',
    code: 'CHAR_01',
    name: 'Chú Minh (Mới)',
    visualDnaEn: '50yo Vietnamese man, silver glasses, neat beard',
    defaultOutfitEn: 'olive linen shirt',
    updatedAt: '2026-11-27T02:10:00.000Z'
  });

  const displayed = resolveDisplayedStoryboardCast({
    storyboardCharacterPool: [editedChar],
    castSheetFallback: [],
    hasAuthoritativeCastSheet: false,
    characterConsistencyNotes: 'CHAR_01 (Anh Khoa): 30 tuổi mặc áo sơ mi trắng.',
    frames: [
      {
        id: 'scene-1-1a',
        kind: 'scene',
        label: 'Cảnh 1',
        sceneNumber: 1,
        shotCode: '1A',
        aspectRatio: '9:16',
        basePromptEn: 'CHAR_01 walks in the garden',
        cleanPrompt: 'CHAR_01 walks in the garden',
        charactersPresent: ['CHAR_01'],
        excludedFields: [],
        videoPrompt: null
      }
    ],
    imageOutputUpdatedAt: imageOutputCreatedAt
  });

  assert.equal(displayed.length, 1);
  assert.equal(displayed[0].name, 'Chú Minh (Mới)');
  assert.equal(displayed[0].defaultOutfitEn, 'olive linen shirt');
});

test('Newer Agent 6a v2 output still updates unlocked auto-synced character from v1, while locked visual sheet preserves custom name and role', () => {
  const v1Ts = '2026-11-27T01:00:00.000Z';
  const v2Ts = '2026-11-27T02:00:00.000Z';

  const autoV1Unlocked = makeChannelChar({
    id: 'char_auto_ch1_char_01',
    code: 'CHAR_01',
    name: 'Bà Lan',
    roleVi: 'Mẹ chồng',
    visualDnaEn: '55yo Vietnamese woman, green ao ba ba',
    defaultOutfitEn: 'emerald green ao ba ba',
    portraitSheetLocalKey: null,
    referenceSheetLocalKey: null,
    createdAt: v1Ts,
    updatedAt: v1Ts
  });

  const lockedChar = makeChannelChar({
    id: 'char_locked_02',
    code: 'CHAR_02',
    name: 'Minh Anh (Đã khóa)',
    roleVi: 'Nữ chính khóa kênh',
    visualDnaEn: '26yo Vietnamese woman, sleek bob hair',
    defaultOutfitEn: 'cream silk blouse',
    portraitSheetLocalKey: 'char_portrait_ch1_char_locked_02',
    referenceSheetLocalKey: null,
    createdAt: v1Ts,
    updatedAt: v1Ts
  });

  const castSheetV2 = [
    {
      code: 'CHAR_01',
      name: 'Bà Lan (Tập 2)',
      role_vi: 'Mẹ chồng nghiêm khắc',
      visual_dna_en: '55yo Vietnamese woman, pearl earrings, silver bun',
      default_outfit_en: 'burgundy velvet ao dai'
    },
    {
      code: 'CHAR_02',
      name: 'Minh Anh',
      role_vi: 'Con dâu',
      visual_dna_en: '26yo Vietnamese woman, long wavy hair',
      default_outfit_en: 'blue denim jacket'
    }
  ];

  const { pool } = buildEffectiveCharacterPoolForStoryboard({
    characters: [autoV1Unlocked, lockedChar],
    castSheetFallback: castSheetV2,
    hasAuthoritativeCastSheet: true,
    imageOutputUpdatedAt: v2Ts
  });

  const c1 = pool.find((c) => c.code === 'CHAR_01');
  const c2 = pool.find((c) => c.code === 'CHAR_02');
  assert.ok(c1);
  assert.ok(c2);
  // Unlocked auto-synced character updated by newer v2
  assert.equal(c1.name, 'Bà Lan (Tập 2)');
  assert.equal(c1.defaultOutfitEn, 'burgundy velvet ao dai');
  // Locked character preserves custom name, role, DNA, and outfit
  assert.equal(c2.name, 'Minh Anh (Đã khóa)');
  assert.equal(c2.roleVi, 'Nữ chính khóa kênh');
  assert.equal(c2.defaultOutfitEn, 'cream silk blouse');
});



