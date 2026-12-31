import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  SCHEMA_VERSION
} from '../types/domain';
import { CleanSceneFrame, mapCleanFrameToChannelSlotKey } from './cleanFrameStoryboard';
import { buildShotContinuityPlan, MAX_IMAGE_CONDITIONING_REFS, resolveConcreteLocationSpec } from './characterContinuity';
import { enforceFramingRulesForShot, mapStageDirectionAndEmotionToEnglish } from './offlineWave1Generators';
import { parseRawScreenplay } from './rawScreenplayConverter';
import { normalizePronounsByCast } from './translateOfflineService';
import {
  applyVisionFixPatchToPromptEn,
  buildCharacterVoiceDnaEn,
  buildEmptyLocationPlatePromptEn,
  buildEnvironmentOnlyStyleLock,
  buildGoogleFlowIngredientRecipe,
  buildMasterStyleAnchorPromptEn,
  buildMasterStyleLockBlockEn,
  buildMultiPlatformExternalRenderPack,
  buildSyncedMotionPromptEn,
  detectDialectDriftRisksForNativeAudio,
  detectLexicalDialectMismatch,
  extractAutoSyncLocationsFromOutputs,
  extractShortUpperOutfitEn,
  hasDynamicCameraMovement,
  inferAccentEnFromVoiceVi,
  isPanickedOrHesitantDeliveryTone,
  mergeChannelLocationsWithSceneBible,
  normalizeLocationCode,
  normalizeVisionAuditResponse,
  resolvePreviousShotAnchor,
  sanitizeSpeakingVerbsForNativeAudioAction,
  sanitizeSpeakingVerbsForSilentRender,
  stripDuplicateStyleTail,
  stripMismatchedEnvironmentStyleClauses,
  stripSceneSpecificPropsForEmptyPlate,
  stripWardrobeColorComparisonsFromPalette,
  validateContinuityAuditPayload,
  VEO3_SHORT_STYLE_ANCHOR_EN
} from './sceneConsistencyEngine';

const SAMPLE_CHARACTERS: ChannelCharacter[] = [
  {
    id: 'char_minh',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'CHAR_01',
    name: 'Minh Anh',
    roleVi: 'Nhân vật chính',
    visualDnaVi: 'Nữ 27 tuổi, tóc bob đen ngắn, đeo kính gọng tròn mảnh',
    visualDnaEn:
      '27-year-old Vietnamese woman, sleek chin-length black bob hair, thin gold round glasses, warm natural skin',
    defaultOutfitEn: 'Tailored cream linen blazer over white ribbed knit top',
    signaturePropsEn: 'Matte terracotta ceramic mug',
    portraitSheetLocalKey: 'char_portrait_minh',
    referenceSheetLocalKey: 'char_body_minh',
    referenceSheetDriveFileId: null,
    referenceSheetDriveUrl: null,
    referenceSheetMimeType: 'image/png',
    referenceSheetSource: 'uploaded',
    isLocked: true,
    schemaVersion: SCHEMA_VERSION,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z'
  }
];

const SAMPLE_LOCATIONS: ChannelLocation[] = [
  {
    id: 'loc_cafe',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'LOC_01',
    nameVi: 'Quán cà phê nắng sáng góc phố',
    settingDnaVi: 'Quán cà phê góc phố Sài Gòn đầy nắng sáng với bàn gỗ sồi và cửa kính vòm',
    settingDnaEn:
      'Sunlit Saigon corner coffee shop interior with warm oak counters, floor-to-ceiling arched steel-framed windows, hanging monstera planters, terracotta tiled floor',
    lightingTimeEn: 'Golden morning sunlight casting diagonal window shadows at 8 AM',
    colorPaletteEn: 'Warm amber, terracotta, deep forest green, matte cream',
    keyPropsEn: 'Vintage brass espresso machine on right counter, ceramic pour-over dripper on window table',
    negativeTraitsEn: 'fluorescent office lighting, neon signage',
    referencePlateLocalKey: 'loc_plate_ch_1_loc_cafe',
    referencePlateDriveFileId: null,
    referencePlateDriveUrl: null,
    referencePlateMimeType: 'image/png',
    referencePlateSource: 'uploaded',
    isLocked: true,
    schemaVersion: SCHEMA_VERSION,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-05T10:00:00.000Z'
  }
];

const SAMPLE_STYLE_LOCK: ChannelStyleLock = {
  enabled: true,
  styleNameVi: 'Điện ảnh Kodak ấm áp chuẩn kênh',
  visualStyleEn: 'Editorial photorealistic cinema, Kodak Portra 400 organic film texture',
  cameraLensEn: '35mm anamorphic prime lens, gentle bokeh falloff',
  lightingColorGradeEn: 'Warm golden key light with soft teal shadows, subtle halation',
  negativeStyleEn: '3D CGI plastic skin, anime, oversaturated HDR',
  styleAnchorLocalKey: 'style_anchor_ch_1',
  styleAnchorDriveFileId: null,
  styleAnchorDriveUrl: null,
  updatedAt: '2026-01-05T11:00:00.000Z'
};

const SAMPLE_FRAMES: CleanSceneFrame[] = [
  {
    id: 'scene-1-1a',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    isSceneAnchor: true,
    label: 'Cảnh 1A · Toàn cảnh mở đầu',
    aspectRatio: '9:16',
    cameraAngle: 'establishing_wide',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01'],
    basePromptEn: 'CHAR_01 sits by the arched window sipping morning coffee calmly',
    cleanPrompt: 'CHAR_01 sits by the arched window sipping morning coffee calmly',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'Slow dolly-in',
      motionPromptEn: 'Slow dolly-in toward CHAR_01 lifting ceramic mug as morning dust motes drift.',
      cleanMotionPrompt: 'Slow dolly-in toward CHAR_01 lifting ceramic mug as morning dust motes drift.',
      excludedFields: []
    }
  },
  {
    id: 'scene-2-2a',
    kind: 'scene',
    sceneNumber: 2,
    shotCode: '2A',
    isSceneAnchor: true,
    label: 'Cảnh 2A · Cận cảnh mở sổ tay',
    aspectRatio: '9:16',
    cameraAngle: 'closeup_reaction',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01'],
    basePromptEn: 'CHAR_01 opens a leather notebook on the oak table and starts writing ideas',
    cleanPrompt: 'CHAR_01 opens a leather notebook on the oak table and starts writing ideas',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'Smooth handheld pan',
      motionPromptEn: 'Smooth handheld pan from steaming mug to pen gliding across paper.',
      cleanMotionPrompt: 'Smooth handheld pan from steaming mug to pen gliding across paper.',
      excludedFields: []
    }
  }
];

test('normalizeLocationCode standardizes codes to LOC_XX format', () => {
  assert.equal(normalizeLocationCode('loc1'), 'LOC_01');
  assert.equal(normalizeLocationCode('LOC_2'), 'LOC_02');
  assert.equal(normalizeLocationCode('  cafe_front  '), 'LOC_CAFE_FRONT');
  assert.equal(normalizeLocationCode('', 3), 'LOC_03');
});

test('Location Bible auto-sync preserves manual edits made after Agent 6a timestamp', () => {
  const imageResult = {
    scene_bible: [
      {
        location_id: 'LOC_01',
        name_vi: 'Quán cà phê cũ từ 6a',
        setting_dna_en: 'Generic old cafe description from agent 6a',
        lighting_time_en: 'Flat midday light'
      },
      {
        location_id: 'LOC_02',
        name_vi: 'Phòng làm việc tối giản',
        setting_dna_en: 'Minimalist sunlit studio loft with concrete desk and linen curtains',
        lighting_time_en: 'Soft afternoon north window light'
      }
    ]
  };

  const sync = extractAutoSyncLocationsFromOutputs({
    imageResult,
    existingLocations: SAMPLE_LOCATIONS,
    channelId: 'ch_1',
    ownerId: 'uid_1',
    imageOutputUpdatedAt: '2026-01-04T00:00:00.000Z'
  });

  // LOC_01 was edited AFTER Agent 6a output and is locked -> MUST NOT be overwritten
  const loc1 = sync.mergedLocations.find((l) => l.code === 'LOC_01');
  assert.ok(loc1);
  assert.equal(loc1.nameVi, 'Quán cà phê nắng sáng góc phố');
  assert.match(loc1.settingDnaEn, /Saigon corner coffee shop/);

  // LOC_02 is newly discovered -> MUST be added to toUpsert & mergedLocations
  const loc2 = sync.toUpsert.find((l) => l.code === 'LOC_02');
  assert.ok(loc2);
  assert.equal(loc2.nameVi, 'Phòng làm việc tối giản');

  const merged = mergeChannelLocationsWithSceneBible({
    channelLocations: SAMPLE_LOCATIONS,
    sceneBibleFallback: [
      {
        id: 'LOC_01',
        nameVi: 'Quán cũ',
        settingDnaEn: 'Old generic cafe',
        lightingTimeEn: 'Flat light'
      }
    ],
    frames: SAMPLE_FRAMES,
    imageOutputUpdatedAt: '2026-01-04T00:00:00.000Z'
  });
  assert.match(merged.effectiveSceneBible[0].settingDnaEn, /Saigon corner coffee shop/);
});

test('buildEmptyLocationPlatePromptEn enforces empty uninhabited space, style lock, and clean English', () => {
  const stdPrompt = buildEmptyLocationPlatePromptEn(SAMPLE_LOCATIONS[0], {
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    format: 'google_flow'
  });
  assert.match(stdPrompt, /ZERO people, ZERO characters/i);
  assert.match(stdPrompt, /Saigon corner coffee shop/i);
  assert.match(stdPrompt, /Kodak Portra 400/i);
  assert.match(stdPrompt, /35mm anamorphic prime lens/i);
  assert.doesNotMatch(stdPrompt, /Quán cà phê/i);

  const mjPrompt = buildEmptyLocationPlatePromptEn(SAMPLE_LOCATIONS[0], {
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '16:9',
    format: 'midjourney_video'
  });
  assert.match(mjPrompt, /--ar 16:9 --style raw --no/);
  assert.match(mjPrompt, /people, humans, characters/);
});

test('buildShotContinuityPlan allocates Empty Location Plate, Prev-Shot, Style Anchor within 4-ref cap & injects Style Lock + Vision Fix Patch', () => {
  const prevFrame = resolvePreviousShotAnchor(SAMPLE_FRAMES[1], SAMPLE_FRAMES);
  assert.equal(prevFrame?.id, 'scene-1-1a');

  const plan = buildShotContinuityPlan({
    frame: SAMPLE_FRAMES[1],
    anchorFrame: SAMPLE_FRAMES[1],
    anchorSlotKey: 'scene_2',
    anchorAssetAvailable: false,
    characters: SAMPLE_CHARACTERS,
    channelLocations: SAMPLE_LOCATIONS,
    availableLocationPlateIds: new Set(['loc_cafe']),
    styleLock: SAMPLE_STYLE_LOCK,
    styleAnchorAvailable: true,
    previousShotFrame: prevFrame,
    previousShotSlotKey: 'scene_1',
    previousShotAssetAvailable: true,
    continuityNoteEn: 'Keep the same terracotta mug placed near the right corner of the oak table',
    visionFixPatchEn: 'Restore cream linen blazer and thin gold round glasses on CHAR_01',
    availableCharacterSheetIds: new Set(['char_minh']),
    availablePortraitSheetIds: new Set(['char_minh']),
    provider: 'gemini'
  });

  assert.equal(plan.styleLockApplied, true);
  assert.equal(plan.previousShotApplied, true);
  assert.ok(plan.activeReferences.length <= MAX_IMAGE_CONDITIONING_REFS);
  assert.ok(
    plan.activeReferences.some((r) => r.role === 'location_plate' && r.locationId === 'loc_cafe'),
    'Should attach locked Empty Location Plate'
  );
  assert.ok(
    plan.activeReferences.some((r) => r.role === 'prev_shot'),
    'Should attach previous shot (N-1) when chaining is enabled'
  );
  assert.match(plan.finalPromptEn, /Kodak Portra 400/);
  assert.match(plan.finalPromptEn, /terracotta mug placed near the right corner/);
  assert.match(plan.finalPromptEn, /Restore cream linen blazer/);
});

test('buildMultiPlatformExternalRenderPack generates valid 4-part packs for Google Flow, Standard, and Midjourney + Video AI', () => {
  const flowPack = buildMultiPlatformExternalRenderPack({
    format: 'google_flow',
    topicTitle: 'Thói quen buổi sáng',
    frames: SAMPLE_FRAMES,
    characters: SAMPLE_CHARACTERS,
    channelLocations: SAMPLE_LOCATIONS,
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    chainPreviousShot: true,
    frameContinuityNotes: {
      scene_2: 'Keep terracotta mug on the right side of the frame'
    },
    mapSlotKey: (f) => `scene_${f.sceneNumber}`
  });

  assert.equal(flowPack.characters.length, 1);
  assert.equal(flowPack.locations.length, 1);
  assert.equal(flowPack.shots.length, 2);
  assert.equal(flowPack.styleLockSummary.enabled, true);
  assert.match(flowPack.sectionTexts.part1Characters, /CHAR_01/);
  assert.match(flowPack.sectionTexts.part2Locations, /EMPTY LOCATION ESTABLISHING PLATE/);
  assert.match(flowPack.sectionTexts.part3StyleLock, /Kodak Portra 400/);
  assert.equal(flowPack.shots[0].flowRecipe.flowMode, 'ingredients_to_video');
  assert.ok(flowPack.shots[0].flowRecipe.ingredients.length <= 3);
  // 1A (establishing_wide) -> 2A (closeup_reaction) is an angle cut, so Flow uses Ingredients to Video / Whisk (<= 3)
  assert.equal(flowPack.shots[1].flowRecipe.flowMode, 'ingredients_to_video');
  assert.ok(flowPack.shots[1].flowRecipe.ingredients.length <= 3);
  assert.match(flowPack.shots[1].flowRecipe.instructionVi, /Ingredients to Video/);
  assert.match(flowPack.shots[1].motionPromptEn, /Smooth handheld pan/);
  assert.match(flowPack.shots[1].imagePromptEn, /Keep terracotta mug on the right side/);

  const mjPack = buildMultiPlatformExternalRenderPack({
    format: 'midjourney_video',
    topicTitle: 'Thói quen buổi sáng',
    frames: SAMPLE_FRAMES,
    characters: SAMPLE_CHARACTERS,
    channelLocations: SAMPLE_LOCATIONS,
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    mapSlotKey: (f) => `scene_${f.sceneNumber}`
  });
  assert.equal(mjPack.hasMotionPrompts, true);
  assert.match(mjPack.shots[0].imagePromptEn, /--ar 9:16/);
  assert.match(mjPack.shots[0].motionPromptEn, /Slow dolly-in/);

  // Step 6a only (no Step 6b videoPrompt yet) -> MUST NOT fabricate Motion Prompts
  const imageOnlyFrames = SAMPLE_FRAMES.map((f) => ({ ...f, videoPrompt: null }));
  const flowImageOnlyPack = buildMultiPlatformExternalRenderPack({
    format: 'google_flow',
    topicTitle: 'Chỉ mới chạy bước 6a Ảnh',
    frames: imageOnlyFrames,
    characters: SAMPLE_CHARACTERS,
    channelLocations: SAMPLE_LOCATIONS,
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    mapSlotKey: (f) => `scene_${f.sceneNumber}`
  });
  assert.equal(flowImageOnlyPack.hasMotionPrompts, false);
  assert.equal(flowImageOnlyPack.shots[0].motionPromptEn, '');
  assert.equal(flowImageOnlyPack.shots[1].motionPromptEn, '');
  assert.doesNotMatch(flowImageOnlyPack.fullText, /\[GOOGLE FLOW \/ VEO MOTION PROMPT\]/);
  assert.doesNotMatch(flowImageOnlyPack.fullText, /Subtle naturalistic cinematic motion/);

  const styleBlock = buildMasterStyleLockBlockEn(SAMPLE_STYLE_LOCK);
  assert.equal(styleBlock.active, true);
  assert.match(styleBlock.styleBlockEn, /35mm anamorphic prime lens/);
});

test('Vision Continuity Audit payload validation, normalization, and fix patch application work deterministically', () => {
  const invalid = validateContinuityAuditPayload({ slotKey: '', targetImage: null });
  assert.equal(invalid.ok, false);

  const validBase64 = 'A'.repeat(128);
  const valid = validateContinuityAuditPayload({
    slotKey: 'scene_2',
    sceneNumber: 2,
    shotCode: '2A',
    targetImage: { mimeType: 'image/jpeg', base64Data: validBase64 },
    references: [
      { role: 'character_sheet', label: 'CHAR_01', mimeType: 'image/jpeg', base64Data: validBase64 }
    ],
    expectedSummary: {
      charactersEn: 'CHAR_01 wearing cream linen blazer',
      locationEn: 'LOC_01 sunlit coffee shop'
    }
  });
  assert.equal(valid.ok, true);

  const normalized = normalizeVisionAuditResponse(
    {
      overallScore: 68,
      scores: { character: 84, outfit: 52, location: 78, styleColor: 58 },
      driftIssuesVi: ['Áo khoác đổi sang màu xanh thay vì blazer linen kem'],
      fixPromptPatchEn: 'Change jacket back to tailored cream linen blazer over white knit top'
    },
    { slotKey: 'scene_2', sceneNumber: 2, shotCode: '2A' }
  );
  assert.equal(normalized.status, 'warn');
  assert.equal(normalized.scores.outfit, 52);
  assert.equal(normalized.driftIssuesVi.length, 1);

  const patchedOnce = applyVisionFixPatchToPromptEn('Base prompt scene 2.', normalized.fixPromptPatchEn);
  assert.match(patchedOnce, /CONTINUITY CORRECTION PATCH:\nChange jacket back/);
  const patchedTwice = applyVisionFixPatchToPromptEn(patchedOnce, 'Updated warm golden light.');
  assert.doesNotMatch(patchedTwice, /Change jacket back/);
  assert.match(patchedTwice, /Updated warm golden light/);
});

test('estimateVietnameseSpeechPacing flags ok, tight, and overflow accurately for 5s clips', async () => {
  const { estimateVietnameseSpeechPacing } = await import('./sceneConsistencyEngine');

  const empty = estimateVietnameseSpeechPacing('', 5);
  assert.equal(empty.status, 'empty');
  assert.equal(empty.wordCount, 0);

  const ok = estimateVietnameseSpeechPacing('Em mang báo cáo tài chính quý này cho anh rồi nè.', 5);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.wordCount, 12);
  assert.ok(ok.estimatedSec <= 5);

  const tight = estimateVietnameseSpeechPacing(
    'Em vừa hoàn thành xong bản báo cáo tài chính quý ba gửi sang cho anh kiểm tra rồi.',
    6
  );
  assert.ok(tight.status === 'tight' || tight.status === 'overflow');

  const overflow = estimateVietnameseSpeechPacing(
    'Thưa anh hôm nay em đã tổng hợp toàn bộ số liệu doanh thu chi phí và dự báo dòng tiền của cả ba chi nhánh trong quý này để trình lên ban giám đốc duyệt ngay chiều nay ạ.',
    5
  );
  assert.equal(overflow.status, 'overflow');
  assert.ok(overflow.recommendedDurationSec > 5);
  assert.match(overflow.messageVi, /Quá dài cho clip 5s/);
});

test('Dual-Mode Lip-Sync: Veo 3 Native Audio injects speaker, Vietnamese dialogue, Listener Lock, and zero-subtitle guard', async () => {
  const baseChar = SAMPLE_CHARACTERS[0];
  const baseLoc = SAMPLE_LOCATIONS[0];

  const char2: ChannelCharacter = {
    ...baseChar,
    id: 'char-2',
    code: 'CHAR_02',
    name: 'Tuấn',
    roleVi: 'Đồng nghiệp',
    visualDnaEn: 'Vietnamese man late 20s, short black hair, rectangular glasses, navy polo shirt'
  };

  const twoCharFrame: CleanSceneFrame = {
    ...SAMPLE_FRAMES[0],
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    videoPrompt: {
      motionPromptEn: 'Slow push-in as Minh Anh leans forward across the warm cafe desk.',
      cameraMovement: 'slow dolly in',
      durationSec: 5,
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      spokenLineVi: 'Em mang báo cáo tài chính quý này cho anh rồi nè.',
      deliveryToneEn: 'warm, confident conversational tone',
      cleanMotionPrompt:
        'Slow push-in as Minh Anh leans forward across the warm cafe desk. Camera movement: slow dolly in.',
      excludedFields: []
    }
  };

  const voiceoverFrame: CleanSceneFrame = {
    ...SAMPLE_FRAMES[1],
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    videoPrompt: {
      motionPromptEn: 'Wide static shot as Minh Anh pours coffee and Tuấn glances at the laptop.',
      cameraMovement: 'static wide',
      durationSec: 6,
      speechMode: 'off_camera_voiceover',
      speakerCode: null,
      spokenLineVi: 'Mỗi buổi sáng, đội ngũ dành năm phút rà soát chỉ số quan trọng nhất.',
      cleanMotionPrompt:
        'Wide static shot as Minh Anh pours coffee and Tuấn glances at the laptop.',
      excludedFields: []
    }
  };

  // Mode A: Veo 3 Native Audio
  const veoPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Kiểm thử Lip-Sync 2 nhân vật',
    frames: [twoCharFrame, voiceoverFrame],
    characters: [baseChar, char2],
    channelLocations: [baseLoc],
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync',
    contentLanguage: 'Tiếng Việt'
  });

  assert.equal(veoPack.hasMotionPrompts, true);
  assert.equal(veoPack.motionAudioMode, 'veo3_native_lipsync');

  const shot1Veo = veoPack.shots[0];
  assert.match(shot1Veo.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_01 \(Minh Anh, [^)]+\)/);
  assert.match(shot1Veo.motionPromptEn, /speaks directly in Vietnamese/);
  assert.match(shot1Veo.motionPromptEn, /"Em mang báo cáo tài chính quý này cho anh rồi nè\."/);
  assert.match(shot1Veo.motionPromptEn, /LISTENER LOCK: CHAR_02 \(Tuấn, [^)]+\) listens attentively with mouth naturally closed/);
  assert.match(shot1Veo.motionPromptEn, /Strictly zero on-screen subtitles, zero burned-in captions/);

  const shot2Veo = veoPack.shots[1];
  assert.match(shot2Veo.motionPromptEn, /OFF-CAMERA VOICEOVER LOCK: All on-screen characters keep mouths naturally closed/);
  assert.doesNotMatch(shot2Veo.motionPromptEn, /DIALOGUE & LIP-SYNC/);

  // Mode B: External Dubbing (Kling Lip Sync / Runway / Voiceover)
  const dubPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Kiểm thử Lồng tiếng ngoài',
    frames: [twoCharFrame, voiceoverFrame],
    characters: [baseChar, char2],
    channelLocations: [baseLoc],
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '16:9',
    format: 'midjourney_video',
    motionAudioMode: 'external_dubbing',
    contentLanguage: 'Tiếng Việt'
  });

  const shot1Dub = dubPack.shots[0];
  assert.match(shot1Dub.motionPromptEn, /EXTERNAL LIP-SYNC READY: CHAR_01 \(Minh Anh, [^)]+\)/);
  assert.match(shot1Dub.motionPromptEn, /mouth area well-lit and completely unobstructed/);
  assert.match(shot1Dub.motionPromptEn, /LISTENER LOCK: CHAR_02 \(Tuấn, [^)]+\) listens quietly with mouth naturally closed/);
  assert.ok(shot1Dub.dialogueCue);
  assert.equal(shot1Dub.dialogueCue?.speakerCode, 'CHAR_01');
  assert.match(shot1Dub.dialogueCue?.cueTextVi || '', /Em mang báo cáo tài chính/);
  assert.match(dubPack.fullText, /\[PHIẾU THOẠI TTS \/ KLING LIP SYNC \/ HEYGEN\]/);

  const shot2Dub = dubPack.shots[1];
  assert.match(shot2Dub.motionPromptEn, /VOICEOVER \/ NON-SPEAKING LOCK: All on-screen characters keep mouths naturally closed/);
  assert.ok(shot2Dub.dialogueCue);
  assert.match(shot2Dub.dialogueCue?.speakerLabelVi || '', /Voiceover/);

  // Interactive per-scene override: swap speaker CHAR_01 -> CHAR_02 and edit line
  const overridePack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Kiểm thử đổi người nói',
    frames: [twoCharFrame],
    characters: [baseChar, char2],
    channelLocations: [baseLoc],
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync',
    mapSlotKey: mapCleanFrameToChannelSlotKey,
    clipSpeechOverrides: {
      scene_1_image: {
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_02',
        spokenLineVi: 'Cảm ơn em, để anh xem ngay bây giờ nhé.',
        durationSec: 6
      }
    }
  });

  const overriddenShot = overridePack.shots[0];
  assert.match(overriddenShot.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn, [^)]+\)/);
  assert.match(overriddenShot.motionPromptEn, /"Cảm ơn em, để anh xem ngay bây giờ nhé\."/);
  assert.match(overriddenShot.motionPromptEn, /LISTENER LOCK: CHAR_01 \(Minh Anh, [^)]+\) listens attentively/);
  assert.equal(overriddenShot.speechSpec?.durationSec, 6);
});

test('Legacy Step 6b clips without speechMode fall back cleanly based on contentGenre & excludedFields', async () => {
  const { resolveEffectiveClipSpeech } = await import('./sceneConsistencyEngine');
  const baseChar = SAMPLE_CHARACTERS[0];

  const legacyFrame: CleanSceneFrame = {
    ...SAMPLE_FRAMES[0],
    charactersPresent: ['CHAR_01'],
    videoPrompt: {
      motionPromptEn: 'Gentle push-in while smiling warmly.',
      cameraMovement: 'gentle push-in',
      durationSec: 5,
      cleanMotionPrompt: 'Gentle push-in while smiling warmly.',
      excludedFields: [{ key: 'spoken_line_vi', value: 'Chào mừng bạn quay trở lại kênh hôm nay.' }]
    }
  };

  const storySpeech = resolveEffectiveClipSpeech({
    frame: legacyFrame,
    matchedCharacters: [baseChar],
    contentGenre: 'storytelling'
  });
  assert.equal(storySpeech?.speechMode, 'on_camera_lipsync');
  assert.equal(storySpeech?.speakerCode, 'CHAR_01');
  assert.equal(storySpeech?.spokenLineVi, 'Chào mừng bạn quay trở lại kênh hôm nay.');

  const eduSpeech = resolveEffectiveClipSpeech({
    frame: legacyFrame,
    matchedCharacters: [baseChar],
    contentGenre: 'educational_explainer'
  });
  assert.equal(eduSpeech?.speechMode, 'off_camera_voiceover');
  assert.equal(eduSpeech?.speakerCode, null);
});

test('Character ↔ Scene ↔ Dialogue Sync: Step 4 dialogue_lines, unpadded/name codes, prefix stripping, narrator lock, swapped codes, and speaker-to-scene bidirectional sync', async () => {
  const { resolveEffectiveClipSpeech, buildMultiPlatformExternalRenderPack } = await import(
    './sceneConsistencyEngine'
  );
  const { extractScriptDialogueLines, syncImageAndVideoStoryboards } = await import(
    './cleanFrameStoryboard'
  );

  const char1 = SAMPLE_CHARACTERS[0]; // CHAR_01 Minh Anh
  const char2: ChannelCharacter = {
    ...char1,
    id: 'char_2',
    code: 'CHAR_02',
    name: 'Tuấn',
    roleVi: 'Đồng nghiệp nam',
    visualDnaEn: '30-year-old Vietnamese man with short black hair and navy polo shirt'
  };
  const baseLoc = SAMPLE_LOCATIONS[0];

  // Step 4 Script output with explicit dialogue_lines (including a swapped code test case on Scene 3!)
  const scriptDialogueLines = extractScriptDialogueLines({
    platform: {
      dialogue_lines: [
        {
          scene_no: 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Minh Anh',
          line_vi: 'Anh xem giúp em bảng ngân sách quý này nhé.'
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_02',
          speaker_name: 'Tuấn',
          line_vi: 'Anh thấy mục chi phí sản xuất giảm rõ rệt rồi đấy.'
        },
        {
          scene_no: 2,
          speaker_code: 'CHAR_01', // Swapped code in Step 4, but speaker_name is unambiguously Tuấn (CHAR_02 in Bible!)
          speaker_name: 'Tuấn',
          line_vi: 'Chiều nay hai đứa mình chốt lịch quay luôn nha.'
        }
      ]
    }
  });
  assert.equal(scriptDialogueLines.length, 3);

  // Case 1: Multi-shot Scene 1 (1A + 1B) where 6b omitted shot_code AND omitted speaker_code on 1B,
  // AND 6a forgot CHAR_02 in 1B's characters_present!
  const rawImgJson = JSON.stringify({
    core: {
      cast_sheet: [
        { code: 'CHAR_01', name: 'Minh Anh', visual_dna_en: char1.visualDnaEn },
        { code: 'CHAR_02', name: 'Tuấn', visual_dna_en: char2.visualDnaEn }
      ],
      scene_bible: [
        { id: 'LOC_01', name_vi: 'Phòng họp', setting_dna_en: baseLoc.settingDnaEn, lighting_time_en: 'Morning sunlight' }
      ]
    },
    platform: {
      aspect_ratio: '16:9',
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          base_prompt_en: 'Medium two-shot of Minh Anh and Tuấn reviewing budget sheet in bright studio.'
        },
        {
          scene: 1,
          shot_code: '1B',
          is_scene_anchor: false,
          camera_angle: 'closeup_reaction',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'], // Deliberately missing CHAR_02 who actually speaks in 1B!
          base_prompt_en: 'Close-up reaction shot during budget review discussion in bright studio.'
        },
        {
          scene: 2,
          shot_code: '2A',
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_1', 'Tuấn'], // Unpadded CHAR_1 + Vietnamese name Tuấn
          base_prompt_en: 'Medium shot in studio discussing filming schedule.'
        }
      ]
    }
  });

  const rawVidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          // shot_code omitted -> must pair 1st clip of Scene 1 to 1A
          duration_sec: 5,
          motion_prompt_en: 'Gentle push-in while Minh Anh hands over the folder.',
          spoken_line_vi: 'Anh xem giúp em bảng ngân sách quý này nhé.'
        },
        {
          scene: 1,
          // shot_code omitted -> must pair 2nd clip of Scene 1 to 1B (NOT dropped!),
          // speaker_code omitted -> must resolve to CHAR_02 (Tuấn) from Step 4 dialogue_lines!
          duration_sec: 5,
          motion_prompt_en: 'Subtle rack focus on speaker nodding with a relieved smile.',
          spoken_line_vi: 'Anh thấy mục chi phí sản xuất giảm rõ rệt rồi đấy.'
        },
        {
          scene: 2,
          shot_code: '2A',
          duration_sec: 5,
          motion_prompt_en: 'Warm handheld medium shot during schedule wrap-up.',
          // speaker_code omitted -> matches Scene 2 swapped-code line where speaker_name is Tuấn -> resolves to CHAR_02!
          spoken_line_vi: 'Chiều nay hai đứa mình chốt lịch quay luôn nha.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(rawImgJson, rawVidJson);
  assert.equal(synced.videoStatus.ok, true);
  assert.equal(synced.frames.length, 3);
  assert.equal(synced.frames[0].videoPrompt?.spokenLineVi, 'Anh xem giúp em bảng ngân sách quý này nhé.');
  assert.equal(synced.frames[1].videoPrompt?.spokenLineVi, 'Anh thấy mục chi phí sản xuất giảm rõ rệt rồi đấy.');
  assert.equal(synced.frames[2].videoPrompt?.spokenLineVi, 'Chiều nay hai đứa mình chốt lịch quay luôn nha.');

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Kiểm thử đồng bộ nhân vật & thoại',
    frames: synced.frames,
    characters: [char1, char2],
    channelLocations: [baseLoc],
    scriptDialogueLines,
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync',
    contentLanguage: 'Tiếng Việt'
  });

  // Shot 1A -> CHAR_01 Minh Anh speaks, CHAR_02 listens
  const shot1A = pack.shots[0];
  assert.equal(shot1A.speechSpec?.speakerCode, 'CHAR_01');
  assert.equal(shot1A.speechSpec?.speakerName, 'Minh Anh');
  assert.match(shot1A.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_01 \(Minh Anh, [^)]+\)/);
  assert.match(shot1A.motionPromptEn, /LISTENER LOCK: CHAR_02/);

  // Shot 1B -> CHAR_02 Tuấn resolved from Step 4 dialogue_lines AND bidirectionally synced into 1B's scene & image prompt!
  const shot1B = pack.shots[1];
  assert.equal(shot1B.speechSpec?.speakerCode, 'CHAR_02');
  assert.equal(shot1B.speechSpec?.speakerName, 'Tuấn');
  assert.equal(shot1B.speechSpec?.speakerSource, 'script_dialogue');
  assert.equal(shot1B.speechSpec?.speakerAutoSyncedToScene, true);
  assert.deepEqual(shot1B.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.match(shot1B.imagePromptEn, /- CHAR_02: 30-year-old Vietnamese man/);
  assert.match(shot1B.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn, [^)]+\)/);
  assert.match(shot1B.motionPromptEn, /LISTENER LOCK: CHAR_01/);
  assert.match(shot1B.motionPromptEn, /Keep CHAR_01, CHAR_02 face, hair, and outfit/);

  // Shot 2A -> Swapped code in Step 4 ("CHAR_01" + "Tuấn") resolves cleanly by character identity to CHAR_02 (Tuấn)!
  const shot2A = pack.shots[2];
  assert.deepEqual(shot2A.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.equal(shot2A.speechSpec?.speakerCode, 'CHAR_02');
  assert.equal(shot2A.speechSpec?.speakerName, 'Tuấn');
  assert.match(shot2A.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn, [^)]+\)/);
  assert.match(shot2A.motionPromptEn, /LISTENER LOCK: CHAR_01/);

  // Case 2: Prefix stripping ("Tuấn: Cảm ơn em nhé!") + unpadded code ("CHAR_2") + Narrator lock ("NARRATOR")
  const prefixFrame: CleanSceneFrame = {
    ...SAMPLE_FRAMES[0],
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    videoPrompt: {
      motionPromptEn: 'Warm medium shot at desk.',
      cameraMovement: 'static',
      durationSec: 5,
      spokenLineVi: 'Tuấn: Cảm ơn em nhiều lắm nhé!',
      cleanMotionPrompt: 'Warm medium shot at desk.',
      excludedFields: []
    }
  };
  const prefixRes = resolveEffectiveClipSpeech({
    frame: prefixFrame,
    matchedCharacters: [char1, char2],
    allCharacters: [char1, char2]
  });
  assert.equal(prefixRes?.speakerCode, 'CHAR_02');
  assert.equal(prefixRes?.speakerName, 'Tuấn');
  assert.equal(prefixRes?.speakerSource, 'line_prefix');
  assert.equal(prefixRes?.spokenLineVi, 'Cảm ơn em nhiều lắm nhé!'); // Prefix stripped so Veo 3 doesn't speak "Tuấn:" aloud
  assert.deepEqual(prefixRes?.listenerCodes, ['CHAR_01']);

  const narratorFrame: CleanSceneFrame = {
    ...SAMPLE_FRAMES[0],
    charactersPresent: ['CHAR_01'],
    videoPrompt: {
      motionPromptEn: 'Wide slow pan across the office.',
      cameraMovement: 'slow pan',
      durationSec: 5,
      speakerCode: 'NARRATOR',
      spokenLineVi: 'Đằng sau mỗi kế hoạch tốt là sự phối hợp nhịp nhàng.',
      cleanMotionPrompt: 'Wide slow pan across the office.',
      excludedFields: []
    }
  };
  const narratorRes = resolveEffectiveClipSpeech({
    frame: narratorFrame,
    matchedCharacters: [char1],
    allCharacters: [char1, char2]
  });
  assert.equal(narratorRes?.speechMode, 'off_camera_voiceover');
  assert.equal(narratorRes?.speakerCode, null);

  // Case 3: Even BEFORE Step 6b runs (rawVidJson empty), Step 4 dialogue_lines still syncs CHAR_02 into Shot 1B!
  const step6aOnlySynced = syncImageAndVideoStoryboards(rawImgJson, '');
  const step6aOnlyPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Kiểm thử đồng bộ trước khi chạy 6b',
    frames: step6aOnlySynced.frames,
    characters: [char1, char2],
    channelLocations: [baseLoc],
    scriptDialogueLines,
    aspectRatio: '16:9',
    format: 'google_flow'
  });
  assert.equal(step6aOnlyPack.hasMotionPrompts, false);
  const pre6bShot1B = step6aOnlyPack.shots[1];
  assert.deepEqual(pre6bShot1B.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.match(pre6bShot1B.imagePromptEn, /- CHAR_02: 30-year-old Vietnamese man/);
});

test('hasDynamicCameraMovement recognizes drift/jolt/follow while keeping dust motes drift and negated camera static', () => {
  assert.equal(hasDynamicCameraMovement('sideways camera drift', ''), true);
  assert.equal(hasDynamicCameraMovement('', 'Subtle lateral drift across the dining table.'), true);
  assert.equal(hasDynamicCameraMovement('slight camera jolt on impact', ''), true);
  assert.equal(hasDynamicCameraMovement('camera follows CHAR_01 slowly', ''), true);

  assert.equal(
    hasDynamicCameraMovement('static tripod', 'Morning dust motes drift through warm sunlight beams.'),
    false
  );
  assert.equal(
    hasDynamicCameraMovement('static locked frame', 'No camera drift, zero zoom or pan.'),
    false
  );
});

test('Empty location plate helpers strip scene-tagged props, style_lock_environment_only leaks, wardrobe color comparisons, and Muse Style Anchor avoids Avoid:', () => {
  assert.equal(
    stripSceneSpecificPropsForEmptyPlate(
      'dark teak dining table, cracked porcelain bowl (Scene 2), spilled cold soup (Scene 3), brass ceiling lamp'
    ),
    'dark teak dining table, brass ceiling lamp'
  );

  const envLock = buildEnvironmentOnlyStyleLock(
    '50mm and 85mm portrait lens, balanced headroom for 1 to 3 characters, natural pores, focus on eyes, silk blouse attire, framed family portrait on wall, warm tungsten ambient glow'
  );
  assert.match(envLock, /50mm and 85mm portrait lens/);
  assert.match(envLock, /framed family portrait on wall/);
  assert.match(envLock, /warm tungsten ambient glow/);
  assert.doesNotMatch(envLock, /balanced headroom|1 to 3 characters|natural pores|focus on eyes|blouse|attire/i);

  assert.equal(
    stripWardrobeColorComparisonsFromPalette(
      'warm teak wood, cream plaster wall, contrasted against crimson red and white cotton cloth, muted brass accents'
    ),
    'warm teak wood, cream plaster wall, muted brass accents'
  );

  const anchorMuse = buildMasterStyleAnchorPromptEn(SAMPLE_STYLE_LOCK, '9:16', { museAiMode: true });
  assert.doesNotMatch(anchorMuse, /\bAvoid:|Zero text|\bno text\b|\bno words\b/i);
  assert.match(anchorMuse, /Kodak Portra 400/);

  const anchorFlow = buildMasterStyleAnchorPromptEn(SAMPLE_STYLE_LOCK, '9:16', { museAiMode: false });
  assert.match(anchorFlow, /\bAvoid:/);
});

test('buildCharacterVoiceDnaEn excludes regional accent and sanitizeSpeakingVerbsForSilentRender converts verbal cues to silent acting', () => {
  const voiceDna = buildCharacterVoiceDnaEn({
    name: 'Bà Hạnh',
    roleVi: 'Mẹ chồng',
    visualDnaEn: '60-year-old Vietnamese woman with silver bun',
    visualDnaVi: 'Phụ nữ 60 tuổi',
    voiceStyleVi: 'Giọng trầm đanh nghiêm khắc'
  });
  assert.match(voiceDna, /^60-year-old woman,/);
  assert.match(voiceDna, /low-pitched|firm stern/);
  assert.doesNotMatch(voiceDna, /Northern|Southern|Central|Vietnamese accent/i);

  const rewritten = sanitizeSpeakingVerbsForSilentRender(
    'CHAR_01 leans forward while speaking sharply, then CHAR_02 argues back and pleads desperately.'
  );
  assert.doesNotMatch(rewritten, /\bwhile speaking\b|\bargues back\b|\bpleads\b/i);
  assert.match(rewritten, /focused non-verbal intensity/);
  assert.match(rewritten, /tense silent posture/);
});

test('Polish 1-3: env-only Style Lock strips deep human/dialogue clauses & protects plain eye-level; speaking-verb filter smooths all adverbs & applies cleanly; Voice DNA maps personality roles without accent repeat', () => {
  // Polish 1: protects architectural eye-level & portrait lens while stripping facial/dialogue/skin/attire leaks
  const complexStyle = [
    'Visual Style: Realistic family drama, keeping foreground and secondary characters clearly recognizable without melted background faces, crisp architectural wood grain, framed family portrait on wall.',
    'Camera & Lens: eye-level architectural tripod framing, natural eye-level medium and medium close-up dialogue framing, 50mm portrait lens, zero wide-angle facial distortion.',
    'Lighting & Color Grade: warm tungsten interior light, clean eye-level facial illumination with subtle eye catchlights, accurate natural skin tones, silk blouse attire.'
  ].join(' ');

  const cleanedEnv = buildEnvironmentOnlyStyleLock(complexStyle);
  assert.match(cleanedEnv, /50mm portrait lens/);
  assert.match(cleanedEnv, /eye-level architectural tripod framing/);
  assert.match(cleanedEnv, /framed family portrait on wall/);
  assert.match(cleanedEnv, /warm tungsten interior light/);
  assert.doesNotMatch(
    cleanedEnv,
    /clearly recognizable|melted background faces|dialogue framing|medium close-up|facial distortion|facial illumination|catchlights|skin tones|attire|blouse|characters/i
  );

  const plateWithLeakyLighting = buildEmptyLocationPlatePromptEn(
    {
      code: 'LOC_01',
      nameVi: 'Phòng khách',
      settingDnaEn: 'Quiet living room with teak altar cabinet.',
      lightingTimeEn: 'Warm 3000K pendant light with clear facial illumination and subtle eye catchlights',
      keyPropsEn: 'ceramic teapot',
      colorPaletteEn: 'warm teak, matte cream'
    },
    {
      aspectRatio: '9:16',
      format: 'muse_ai',
      styleLock: {
        enabled: true,
        styleNameVi: 'Drama',
        visualStyleEn:
          'Naturalistic drama, keeping foreground and secondary characters clearly recognizable without melted background faces, accurate natural skin tones, 1 to 3 characters, attire, eyes',
        cameraLensEn:
          'eye-level architectural perspective, 85mm portrait lens, natural eye-level medium and medium close-up dialogue framing, zero wide-angle facial distortion',
        lightingColorGradeEn:
          'Warm 3000K indoor lighting, clean eye-level facial illumination with subtle eye catchlights',
        updatedAt: '2026-06-01T00:00:00.000Z'
      }
    }
  );
  assert.match(plateWithLeakyLighting, /LIGHTING:\nWarm 3000K pendant light\./);
  assert.match(plateWithLeakyLighting, /eye-level architectural perspective/);
  assert.match(plateWithLeakyLighting, /85mm portrait lens/);
  assert.doesNotMatch(
    plateWithLeakyLighting,
    /facial illumination|catchlights|melted background faces|dialogue framing|facial distortion|skin tones|attire|1 to 3 characters/i
  );

  const cleanAnchor = buildMasterStyleAnchorPromptEn(
    {
      enabled: true,
      styleNameVi: 'Drama',
      visualStyleEn: 'Warm wood textures, accurate natural skin tones, attire, facial features, 1 to 3 characters, eyes',
      cameraLensEn: '35mm anamorphic prime lens, dialogue framing',
      lightingColorGradeEn: 'Balanced warm tungsten and natural daylight',
      updatedAt: '2026-06-01T00:00:00.000Z'
    },
    '9:16',
    { museAiMode: true }
  );
  assert.match(cleanAnchor, /Warm wood textures/);
  assert.match(cleanAnchor, /35mm anamorphic prime lens/);
  assert.doesNotMatch(
    cleanAnchor,
    /skin tones|attire|facial features|1 to 3 characters|dialogue framing|\beyes\b/i
  );

  // Polish 2: smooth speaking-verb rewrites without clunky double-adverb / duplicate gaze / unobstructed lips / after final line
  const dismissive = sanitizeSpeakingVerbsForSilentRender('CHAR_02 turns away speaking dismissively.');
  assert.doesNotMatch(dismissive, /non-verbally dismissively|speaking/i);
  assert.match(dismissive, /reacting with a dismissive, silent expression/);

  const sharp = sanitizeSpeakingVerbsForSilentRender('CHAR_01 speaks sharply after her final line.');
  assert.doesNotMatch(sharp, /gaze sharply|after her final line|\bspeaks\b/i);
  assert.match(sharp, /holds a sharp, silent expression/);

  const sorrowful = sanitizeSpeakingVerbsForSilentRender(
    'CHAR_01 gazes sorrowfully at the tea cup as she speaks softly with clear unobstructed lips.'
  );
  const gazeCount = (sorrowful.match(/\bgaze(?:s|d|ing)?\b/gi) || []).length;
  assert.equal(gazeCount, 1);
  assert.doesNotMatch(sorrowful, /unobstructed lips|\bspeaks\b/i);
  assert.match(sorrowful, /holds a soft, silent expression/);

  const impatient = sanitizeSpeakingVerbsForSilentRender(
    'CHAR_02 argues back impatiently with clear unobstructed lips.'
  );
  assert.doesNotMatch(impatient, /posture impatiently|unobstructed lips|argues back/i);
  assert.match(impatient, /reacts with impatient, tense silent posture/);

  // Polish 3: Role/personality Voice DNA fallbacks use durable physical timbre & pitch without transient emotions or regional accent repeat
  const brazenVoice = buildCharacterVoiceDnaEn({
    name: 'Trà My',
    roleVi: 'Tiểu tam trơ trẽn, lả lơi',
    visualDnaEn: '25-year-old Vietnamese woman, wavy dark hair',
    visualDnaVi: 'Nữ 25 tuổi, ăn mặc gợi cảm',
    voiceStyleVi: ''
  });
  assert.equal(brazenVoice, '25-year-old woman, bright sharp mid-high voice');
  assert.doesNotMatch(
    brazenVoice,
    /playful|teasing|brazen|smug|condescending|vulnerable|Northern|Southern|Central|Vietnamese accent/i
  );

  const arrogantVoice = buildCharacterVoiceDnaEn({
    name: 'Tổng giám đốc',
    roleVi: 'Sếp ngạo mạn, hay nhếch mép khinh khỉnh',
    visualDnaEn: '38-year-old Vietnamese man in sharp navy suit',
    visualDnaVi: 'Nam 38 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(arrogantVoice, '38-year-old man, smooth crisp mid-low voice');
  assert.doesNotMatch(
    arrogantVoice,
    /playful|teasing|brazen|smug|condescending|vulnerable|Northern|Southern|Central|Vietnamese accent/i
  );

  const strictMotherVoice = buildCharacterVoiceDnaEn({
    name: 'Bà Lan',
    roleVi: 'Mẹ chồng nghiêm khắc, cay nghiệt',
    visualDnaEn: '60-year-old Vietnamese woman',
    visualDnaVi: 'Phụ nữ 60 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(strictMotherVoice, '60-year-old woman, firm mature mid-low voice');

  const meekDaughterVoice = buildCharacterVoiceDnaEn({
    name: 'Ngọc',
    roleVi: 'Con dâu cam chịu, nhẫn nhịn',
    visualDnaEn: '28-year-old Vietnamese woman',
    visualDnaVi: 'Nữ 28 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(meekDaughterVoice, '28-year-old woman, soft gentle mid-range voice');

  // Trap case: explicit demeanor ("ngạo mạn, nhếch mép") must win over generic role noun ("Nhân tình")
  const arrogantMistressMale = buildCharacterVoiceDnaEn({
    name: 'Nhân tình (32 tuổi, ngạo mạn, nhếch mép)',
    roleVi: '',
    visualDnaEn: '32-year-old Vietnamese man in tailored shirt',
    visualDnaVi: 'Nam 32 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(arrogantMistressMale, '32-year-old man, smooth crisp mid-low voice');

  const arrogantMistressFemale = buildCharacterVoiceDnaEn({
    name: 'Nhân tình (32 tuổi, ngạo mạn, nhếch mép)',
    roleVi: '',
    visualDnaEn: '32-year-old Vietnamese woman in crimson slip dress',
    visualDnaVi: 'Nữ 32 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(arrogantMistressFemale, '32-year-old woman, cool crisp mid-low voice');

  const plainMistressFemale = buildCharacterVoiceDnaEn({
    name: 'Nhân tình',
    roleVi: 'Tiểu tam trẻ tuổi',
    visualDnaEn: '28-year-old Vietnamese woman',
    visualDnaVi: 'Nữ 28 tuổi',
    voiceStyleVi: ''
  });
  assert.equal(plainMistressFemale, '28-year-old woman, bright sharp mid-high voice');
});

test('buildSyncedMotionPromptEn tightens Native Audio pacing only when dialogue exceeds 20 words or duration exceeds 8s', () => {
  const shortFrame: CleanSceneFrame = {
    id: 'scene-pacing-short',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    isSceneAnchor: true,
    label: 'Cảnh 1A',
    aspectRatio: '9:16',
    cameraAngle: 'establishing_wide',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01'],
    basePromptEn: 'CHAR_01 stands in the living room.',
    cleanPrompt: 'CHAR_01 stands in the living room.',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'static tripod',
      motionPromptEn: 'CHAR_01 holds the envelope calmly.',
      cleanMotionPrompt: 'CHAR_01 holds the envelope calmly.',
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      spokenLineVi: 'Con đã suy nghĩ kỹ rồi, ngày mai con sẽ chuyển đi.',
      deliveryToneEn: 'calm resolute voice',
      excludedFields: []
    }
  };

  const shortPrompt = buildSyncedMotionPromptEn({
    frame: shortFrame,
    matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'northern'
  });
  assert.match(shortPrompt, /Starts speaking promptly with tight natural pacing, no long silent pauses\./);
  assert.doesNotMatch(shortPrompt, /immediately on frame 1 with brisk, crisp natural pacing/);

  const longWordsFrame: CleanSceneFrame = {
    ...shortFrame,
    id: 'scene-pacing-long-words',
    videoPrompt: {
      ...shortFrame.videoPrompt!,
      durationSec: 5,
      spokenLineVi:
        'Suốt năm năm qua con chưa từng đòi hỏi điều gì cho riêng mình, nhưng hôm nay con thật sự không thể tiếp tục im lặng thêm nữa.'
    }
  };

  const longWordsPrompt = buildSyncedMotionPromptEn({
    frame: longWordsFrame,
    matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'auto'
  });
  assert.match(
    longWordsPrompt,
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./
  );
  assert.doesNotMatch(longWordsPrompt, /Starts speaking promptly with tight natural pacing/);

  const longDurationFrame: CleanSceneFrame = {
    ...shortFrame,
    id: 'scene-pacing-long-dur',
    videoPrompt: {
      ...shortFrame.videoPrompt!,
      durationSec: 9,
      spokenLineVi: 'Mẹ nghe con nói một lần thôi.'
    }
  };

  const longDurationPrompt = buildSyncedMotionPromptEn({
    frame: longDurationFrame,
    matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'northern'
  });
  assert.match(
    longDurationPrompt,
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./
  );
});

test('inferAccentEnFromVoiceVi falls back cleanly and compactTone high-emotion check ignores sharp inside Voice DNA', () => {
  assert.equal(inferAccentEnFromVoiceVi('Giọng miền Nam', ''), 'Southern Vietnamese accent');
  assert.equal(inferAccentEnFromVoiceVi('', 'Giọng Hà Nội trầm ấm'), 'Northern Vietnamese accent');
  assert.equal(inferAccentEnFromVoiceVi('Mẹ giọng Bắc, con giọng Nam', ''), '');

  // Character has Voice DNA containing "sharp" ("bright sharp mid-high voice"), while shot compactTone is calm
  const sharpVoiceChar: ChannelCharacter = {
    ...SAMPLE_CHARACTERS[0],
    code: 'CHAR_02',
    name: 'Trà My',
    roleVi: 'Tiểu tam trơ trẽn, lả lơi',
    visualDnaEn: '25-year-old Vietnamese woman, wavy dark hair',
    visualDnaVi: 'Nữ 25 tuổi',
    voiceAccentVi: 'Giọng miền Nam',
    voiceAccentEn: '',
    voiceStyleVi: ''
  };

  const calmShotFrame: CleanSceneFrame = {
    id: 'scene-anti-drift-calm',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    isSceneAnchor: true,
    label: 'Cảnh 1A',
    aspectRatio: '9:16',
    cameraAngle: 'establishing_wide',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_02'],
    basePromptEn: 'CHAR_02 stands calmly.',
    cleanPrompt: 'CHAR_02 stands calmly.',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'static tripod',
      motionPromptEn: 'CHAR_02 turns her head gently.',
      cleanMotionPrompt: 'CHAR_02 turns her head gently.',
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_02',
      spokenLineVi: 'Dạ má, để con tính lại chuyện này.',
      deliveryToneEn: 'calm conversational tone',
      excludedFields: []
    }
  };

  const calmPrompt = buildSyncedMotionPromptEn({
    frame: calmShotFrame,
    matchedCharacters: [sharpVoiceChar],
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'auto'
  });

  // Fallback inferred Southern Vietnamese accent from voiceAccentVi AND appeared only once
  assert.match(calmPrompt, /consistent Southern Vietnamese accent/);
  assert.equal((calmPrompt.match(/Southern Vietnamese accent/gi) || []).length, 1);
  // Voice DNA still has "bright sharp mid-high voice", yet calm compactTone gets "from first word to last"
  assert.match(calmPrompt, /Voice DNA \(CHAR_02: 25-year-old woman, bright sharp mid-high voice\)\./);
  assert.match(
    calmPrompt,
    /Keep the exact same regional pronunciation, cadence, and vocal timbre from first word to last with zero accent drift\./
  );
  assert.doesNotMatch(calmPrompt, /across emotional intensity/);

  // Now change compactTone to an intense emotion -> triggers "across emotional intensity"
  const intensePrompt = buildSyncedMotionPromptEn({
    frame: {
      ...calmShotFrame,
      videoPrompt: {
        ...calmShotFrame.videoPrompt!,
        deliveryToneEn: 'angry sharp scolding tone'
      }
    },
    matchedCharacters: [sharpVoiceChar],
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'auto'
  });
  assert.match(
    intensePrompt,
    /Keep the exact same regional pronunciation, cadence, and vocal timbre across emotional intensity with zero accent drift\./
  );
});

test('Native Audio PHẦN 4 emits [VOICE & ACCENT LOCK] header and GATE 4 detector warns on lexical dialect mismatch & unpinned multi-clip speakers', () => {
  assert.equal(detectLexicalDialectMismatch('Con hổng làm đâu nghen!', 'northern')?.mismatchedRegion, 'southern');
  assert.equal(detectLexicalDialectMismatch('Dạ má, để con tính vậy ha.', 'southern'), null);
  assert.equal(detectLexicalDialectMismatch('Vâng ạ, con biết rồi nhé.', 'southern')?.mismatchedRegion, 'northern');

  const northChar: ChannelCharacter = {
    ...SAMPLE_CHARACTERS[0],
    code: 'CHAR_01',
    name: 'Bà Hạnh',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent'
  };
  const unpinnedChar: ChannelCharacter = {
    ...SAMPLE_CHARACTERS[0],
    id: 'char_lan',
    code: 'CHAR_02',
    name: 'Lan',
    voiceAccentVi: '',
    voiceAccentEn: ''
  };

  const frames: CleanSceneFrame[] = [
    {
      id: 'f-1a',
      kind: 'scene',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      label: 'Cảnh 1A',
      aspectRatio: '9:16',
      cameraAngle: 'establishing_wide',
      locationId: 'LOC_01',
      charactersPresent: ['CHAR_01'],
      basePromptEn: 'CHAR_01 stands in living room.',
      cleanPrompt: 'CHAR_01 stands in living room.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'static tripod',
        motionPromptEn: 'CHAR_01 turns slightly.',
        cleanMotionPrompt: 'CHAR_01 turns slightly.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_01',
        spokenLineVi: 'Con hổng chịu nổi nữa đâu nghen!',
        deliveryToneEn: 'Northern Vietnamese accent, tense voice',
        excludedFields: []
      }
    },
    {
      id: 'f-2a',
      kind: 'scene',
      sceneNumber: 2,
      shotCode: '2A',
      isSceneAnchor: true,
      label: 'Cảnh 2A',
      aspectRatio: '9:16',
      cameraAngle: 'establishing_wide',
      locationId: 'LOC_01',
      charactersPresent: ['CHAR_02'],
      basePromptEn: 'CHAR_02 stands near doorway.',
      cleanPrompt: 'CHAR_02 stands near doorway.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'static tripod',
        motionPromptEn: 'CHAR_02 exhales quietly.',
        cleanMotionPrompt: 'CHAR_02 exhales quietly.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_02',
        spokenLineVi: 'Con biết lỗi của con rồi.',
        deliveryToneEn: 'quiet voice',
        excludedFields: []
      }
    },
    {
      id: 'f-3a',
      kind: 'scene',
      sceneNumber: 3,
      shotCode: '3A',
      isSceneAnchor: true,
      label: 'Cảnh 3A',
      aspectRatio: '9:16',
      cameraAngle: 'establishing_wide',
      locationId: 'LOC_01',
      charactersPresent: ['CHAR_02'],
      basePromptEn: 'CHAR_02 steps forward.',
      cleanPrompt: 'CHAR_02 steps forward.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'static tripod',
        motionPromptEn: 'CHAR_02 steps forward.',
        cleanMotionPrompt: 'CHAR_02 steps forward.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_02',
        spokenLineVi: 'Xin mẹ đừng giận con nữa.',
        deliveryToneEn: 'quiet voice',
        excludedFields: []
      }
    }
  ];

  const nativePack = buildMultiPlatformExternalRenderPack({
    frames,
    characters: [northChar, unpinnedChar],
    channelLocations: SAMPLE_LOCATIONS,
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'auto'
  });

  assert.match(
    nativePack.sectionTexts.part4Shots,
    /\[VOICE & ACCENT LOCK: CHAR_01 = Northern Vietnamese accent \| CHAR_02 = Auto Vietnamese \(chưa khóa vùng miền\)\]/
  );
  assert.equal(nativePack.shots[0].effectiveVoiceAccentEn, 'Northern Vietnamese accent');
  assert.ok(
    (nativePack.museSanitizationNotesVi || []).some(
      (n) => /1A/.test(n) && /CHAR_01/.test(n) && /hổng|nghen/.test(n) && /SỬA 1A/.test(n)
    )
  );
  assert.ok(
    (nativePack.museSanitizationNotesVi || []).some(
      (n) => /CHAR_02/.test(n) && /2 clip thoại/.test(n) && /chưa khóa vùng miền/.test(n)
    )
  );

  // Silent Render must NOT emit [VOICE & ACCENT LOCK] or Native Audio dialect warnings
  const silentPack = buildMultiPlatformExternalRenderPack({
    frames,
    characters: [northChar, unpinnedChar],
    channelLocations: SAMPLE_LOCATIONS,
    styleLock: SAMPLE_STYLE_LOCK,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'silent_render',
    museVoiceAccent: 'auto'
  });
  assert.doesNotMatch(silentPack.sectionTexts.part4Shots, /\[VOICE & ACCENT LOCK:/);
  assert.ok(
    !(silentPack.museSanitizationNotesVi || []).some((n) => /chưa khóa vùng miền|hổng/.test(n))
  );

  // Direct call test for detectDialectDriftRisksForNativeAudio
  const directNotes = detectDialectDriftRisksForNativeAudio({
    shots: nativePack.shots,
    characters: [northChar, unpinnedChar],
    museVoiceAccent: 'auto'
  });
  assert.ok(directNotes.length >= 2);
});

test('buildSyncedMotionPromptEn uses hesitant trembling-hurried pacing for panicked/hesitant short shots while excluding composed/restrained trembling', () => {
  assert.equal(isPanickedOrHesitantDeliveryTone('panicked, stammering, cornered'), true);
  assert.equal(isPanickedOrHesitantDeliveryTone('hesitant trembling voice'), true);
  assert.equal(isPanickedOrHesitantDeliveryTone('flustered shocked whisper'), true);
  assert.equal(isPanickedOrHesitantDeliveryTone('trembling voice'), true);
  assert.equal(isPanickedOrHesitantDeliveryTone('trembling restrained voice'), false);
  assert.equal(isPanickedOrHesitantDeliveryTone('trembling but composed'), false);
  assert.equal(isPanickedOrHesitantDeliveryTone('trembling yet firm'), false);
  assert.equal(isPanickedOrHesitantDeliveryTone('trembling yet calm and steady'), false);

  const panicked3CFrame: CleanSceneFrame = {
    id: 'scene-3c-panicked',
    kind: 'scene',
    sceneNumber: 3,
    shotCode: '3C',
    isSceneAnchor: false,
    label: 'Cảnh 3C',
    aspectRatio: '9:16',
    cameraAngle: 'closeup_reaction',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01'],
    basePromptEn: 'CHAR_01 steps back clutching the papers.',
    cleanPrompt: 'CHAR_01 steps back clutching the papers.',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'subtle handheld',
      motionPromptEn: 'CHAR_01 recoils slightly.',
      cleanMotionPrompt: 'CHAR_01 recoils slightly.',
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      spokenLineVi: 'Em... em không cố ý làm vậy đâu!',
      deliveryToneEn: 'panicked, stammering, cornered',
      excludedFields: []
    }
  };

  const hesitantPacingRe =
    /Starts speaking promptly with natural hesitant pauses and a slightly trembling, hurried cadence, keeping the final words clear without clipping\./;
  const defaultPacingRe =
    /Starts speaking promptly with tight natural pacing, no long silent pauses\./;
  const briskPacingRe =
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./;

  for (const tone of [
    'panicked, stammering, cornered',
    'hesitant, cornered voice',
    'flustered shocked tone',
    'trembling voice'
  ]) {
    const prompt = buildSyncedMotionPromptEn({
      frame: {
        ...panicked3CFrame,
        videoPrompt: { ...panicked3CFrame.videoPrompt!, deliveryToneEn: tone }
      },
      matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
      matchedLocation: null,
      exportFormat: 'muse_ai',
      audioMode: 'veo3_native_lipsync',
      museVoiceAccent: 'northern'
    });
    assert.match(prompt, hesitantPacingRe);
    assert.doesNotMatch(prompt, /no long silent pauses|zero dead air/);
  }

  for (const controlledTone of [
    'trembling restrained voice',
    'trembling but composed',
    'trembling yet firm'
  ]) {
    const prompt = buildSyncedMotionPromptEn({
      frame: {
        ...panicked3CFrame,
        videoPrompt: { ...panicked3CFrame.videoPrompt!, deliveryToneEn: controlledTone }
      },
      matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
      matchedLocation: null,
      exportFormat: 'muse_ai',
      audioMode: 'veo3_native_lipsync',
      museVoiceAccent: 'northern'
    });
    assert.match(prompt, defaultPacingRe);
    assert.doesNotMatch(prompt, hesitantPacingRe);
  }

  const longPanickedPrompt = buildSyncedMotionPromptEn({
    frame: {
      ...panicked3CFrame,
      videoPrompt: {
        ...panicked3CFrame.videoPrompt!,
        durationSec: 5,
        spokenLineVi:
          'Em xin anh đừng nói với mẹ chuyện tối hôm qua vì thật sự em không hề biết mọi việc lại đi xa đến mức này đâu!'
      }
    },
    matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync',
    museVoiceAccent: 'northern'
  });
  assert.match(longPanickedPrompt, briskPacingRe);
  assert.doesNotMatch(longPanickedPrompt, hesitantPacingRe);
});

test('sanitizeSpeakingVerbsForNativeAudioAction & buildSyncedMotionPromptEn smooth leading speaking verbs concisely without silent/non-verbal leaks or losing dialogue locks', () => {
  const s1 = sanitizeSpeakingVerbsForNativeAudioAction('CHAR_01 leans forward while speaking.');
  assert.equal(s1, 'CHAR_01 leans forward with tense focus.');

  const s2 = sanitizeSpeakingVerbsForNativeAudioAction('CHAR_02 turns away speaking dismissively.');
  assert.equal(s2, 'CHAR_02 turns away reacting with a dismissive expression.');

  const s3 = sanitizeSpeakingVerbsForNativeAudioAction('CHAR_01 speaks sharply after her final line.');
  assert.equal(s3, 'CHAR_01 holds a sharp expression.');

  const s4 = sanitizeSpeakingVerbsForNativeAudioAction('CHAR_02 argues back sharply while pleading.');
  assert.equal(s4, 'CHAR_02 reacts with sharp tension and earnest urgency.');

  const s5 = sanitizeSpeakingVerbsForNativeAudioAction('CHAR_01 trembles while pleading desperately.');
  assert.equal(s5, 'CHAR_01 trembles with desperate urgency.');

  for (const cleaned of [s1, s2, s3, s4, s5]) {
    assert.doesNotMatch(cleaned, /\bsilent\b|\bin silence\b|\bnon-verbally\b|\bquiet\b/i);
  }

  const baseFrame: CleanSceneFrame = {
    id: 'scene-native-smooth-action',
    kind: 'scene',
    sceneNumber: 2,
    shotCode: '2B',
    isSceneAnchor: false,
    label: 'Cảnh 2B',
    aspectRatio: '9:16',
    cameraAngle: 'closeup_reaction',
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01'],
    basePromptEn: 'CHAR_01 turns slightly toward the doorway.',
    cleanPrompt: 'CHAR_01 turns slightly toward the doorway.',
    excludedFields: [],
    videoPrompt: {
      durationSec: 5,
      cameraMovement: 'static tripod',
      motionPromptEn: 'CHAR_01 turns away speaking dismissively while pleading.',
      cleanMotionPrompt: 'CHAR_01 turns away speaking dismissively while pleading.',
      speechMode: 'on_camera_lipsync',
      speakerCode: 'CHAR_01',
      spokenLineVi: 'Thôi đừng nói thêm gì nữa.',
      deliveryToneEn: 'cold firm tone',
      excludedFields: []
    }
  };

  for (const rawMotion of [
    'CHAR_01 leans forward while speaking.',
    'CHAR_01 turns away speaking dismissively.',
    'CHAR_01 speaks sharply after her final line.',
    'CHAR_01 argues back sharply.',
    'CHAR_01 trembles while pleading.'
  ]) {
    const prompt = buildSyncedMotionPromptEn({
      frame: {
        ...baseFrame,
        videoPrompt: { ...baseFrame.videoPrompt!, motionPromptEn: rawMotion }
      },
      matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
      matchedLocation: null,
      exportFormat: 'muse_ai',
      audioMode: 'veo3_native_lipsync',
      museVoiceAccent: 'northern'
    });

    assert.doesNotMatch(
      prompt,
      /\bwhile speaking\b|\bspeaking dismissively\b|\bspeaks sharply\b|\bargues back\b|\bwhile pleading\b/i
    );
    assert.doesNotMatch(prompt, /\bin silence\b|\bnon-verbally\b|\bsilent posture\b|\bsilent expression\b/i);
    assert.match(
      prompt,
      /Single speaker CHAR_01 speaks in consistent Northern Vietnamese accent \(consistent voice timbre across shots, cold firm tone\): "Thôi đừng nói thêm gì nữa\."\./
    );
    assert.match(prompt, /Starts speaking promptly with tight natural pacing, no long silent pauses\./);
    assert.match(prompt, /Voice DNA \(CHAR_01:/);
    assert.match(
      prompt,
      /Keep the exact same regional pronunciation, cadence, and vocal timbre from first word to last with zero accent drift\./
    );

    const leadingSentence = prompt.split('Locked tripod camera')[0].trim();
    const leadingWords = leadingSentence.split(/\s+/).length;
    assert.ok(leadingWords <= 10, `Expected concise leading action (<= 10 words), got ${leadingWords}: ${leadingSentence}`);
    const totalWords = prompt.trim().split(/\s+/).length;
    assert.ok(totalWords <= 95, `Expected balanced Native Audio prompt, got ${totalWords} words:\n${prompt}`);
  }

  // Silent shot in veo3_native_lipsync mode stays untouched by Native Audio on-camera action smoother
  const silentInNativePrompt = buildSyncedMotionPromptEn({
    frame: {
      ...baseFrame,
      videoPrompt: {
        ...baseFrame.videoPrompt!,
        speechMode: 'silent',
        spokenLineVi: '',
        motionPromptEn: 'CHAR_01 speaks sharply across the room.'
      }
    },
    matchedCharacters: SAMPLE_CHARACTERS.slice(0, 1),
    matchedLocation: null,
    exportFormat: 'muse_ai',
    audioMode: 'veo3_native_lipsync'
  });
  assert.match(silentInNativePrompt, /^CHAR_01 speaks sharply across the room\./);
});

test('Pha 3: Empty Plate forwards settingDnaVi, strips urban style clauses & duplicate style blocks, Veo 3 uses short anchor sentence, Google Flow caps <= 3 Ingredients with cluster Master & strict mode split, and binds dynamic upper_outfit', () => {
  const urbanStyleLock: ChannelStyleLock = {
    ...SAMPLE_STYLE_LOCK,
    enabled: true,
    visualStyleEn: 'Naturalistic Vietnamese TV drama in authentic middle-class Vietnamese urban home interiors',
    cameraLensEn: '35mm cinema lens',
    lightingColorGradeEn: 'warm natural daylight, balanced contrast, realistic film grain and authentic natural skin textures across every single frame in the episode'
  };

  // 1. LOC_05 Empty Plate forwards settingDnaVi -> includes "closed wooden main door", strips urban style clause
  const loc05: ChannelLocation = {
    id: 'loc_05',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'LOC_05',
    nameVi: 'Hiên trước cửa chính',
    settingDnaVi: 'Hiên ngoài, cửa chính đã khép, bậc thềm gạch cũ',
    settingDnaEn: '',
    lightingTimeEn: 'Soft natural outdoor daylight under porch eaves',
    keyPropsEn: '',
    colorPaletteEn: 'warm plaster, muted tile gray',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    schemaVersion: SCHEMA_VERSION
  };
  const loc05Plate = buildEmptyLocationPlatePromptEn(loc05, {
    styleLock: urbanStyleLock,
    aspectRatio: '16:9',
    format: 'google_flow'
  });
  assert.match(loc05Plate, /closed wooden main door/i);
  assert.doesNotMatch(loc05Plate, /urban home interiors/i);
  assert.doesNotMatch(loc05Plate, /sofa|teapot/i);

  // Urban style clause IS preserved for genuinely urban indoor locations
  assert.match(
    stripMismatchedEnvironmentStyleClauses(urbanStyleLock.visualStyleEn, {
      nameVi: 'Căn hộ chung cư hiện đại',
      settingDnaEn: 'Modern city apartment living room'
    }),
    /urban home interiors/i
  );

  // 2. stripDuplicateStyleTail keeps at most 1 MASTER STYLE & COLOR LOCK block
  const duplicated = 'Frame content.\n\nMASTER STYLE & COLOR LOCK:\nVisual Style: Natural.\n\nMASTER STYLE & COLOR LOCK:\nVisual Style: Natural.';
  const deduped = stripDuplicateStyleTail(duplicated, 'Visual Style: Natural.');
  assert.equal((deduped.match(/MASTER STYLE & COLOR LOCK:/g) || []).length, 1);

  // 3. Dynamic upper_outfit extraction matches Mai / Phong / Tuấn
  const mai: ChannelCharacter = {
    id: 'c15',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'CHAR_15',
    name: 'Mai',
    roleVi: 'Vợ',
    visualDnaVi: 'Nữ 28 tuổi',
    visualDnaEn: '28-year-old Vietnamese woman',
    defaultOutfitEn: 'worn dusty-pink puff-sleeve blouse, gray trousers, beige sandals',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    schemaVersion: SCHEMA_VERSION
  };
  const phong: ChannelCharacter = {
    id: 'c16',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'CHAR_16',
    name: 'Phong',
    roleVi: 'Anh chồng',
    visualDnaVi: 'Nam 34 tuổi',
    visualDnaEn: '34-year-old Vietnamese man',
    defaultOutfitEn: 'white sleeveless tank top, black fabric trousers',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    schemaVersion: SCHEMA_VERSION
  };
  const tuan: ChannelCharacter = {
    id: 'c17',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'CHAR_17',
    name: 'Tuấn',
    roleVi: 'Chồng',
    visualDnaVi: 'Nam 30 tuổi',
    visualDnaEn: '30-year-old Vietnamese man',
    defaultOutfitEn: 'navy-blue t-shirt, dark jeans',
    voiceAccentVi: 'Giọng miền Bắc',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    schemaVersion: SCHEMA_VERSION
  };
  assert.equal(extractShortUpperOutfitEn(mai), 'dusty-pink blouse');
  assert.equal(extractShortUpperOutfitEn(phong), 'white tank top');
  assert.equal(extractShortUpperOutfitEn(tuan), 'navy-blue t-shirt');

  // 4. End-to-end Google Flow / Whisk Pack:
  //    - 1A Master (3 chars + LOC_04) -> <= 3 [NV_nói, NV2, LOC_04], no STYLE_LOCK image
  //    - 2B Child 2-person same cluster -> [ANCHOR_1A, NV_nói, NV_nghe] (no LOC_04, no STYLE_LOCK)
  //    - 3C Child 1-person same cluster -> [ANCHOR_1A, NV_nói]
  //    - 3D Continuous adjacent same loc + same char + same angle -> frames_to_video (<= 3)
  //    - 4A reverse_shot -> resolvePreviousShotAnchor === null & ingredients_to_video
  //    - 5A LOC_05 -> resolvePreviousShotAnchor === null (cannot cross LOC_04 -> LOC_05)
  const loc04: ChannelLocation = {
    id: 'loc_04',
    ownerId: 'uid_1',
    channelId: 'ch_1',
    code: 'LOC_04',
    nameVi: 'Phòng khách kiêm bàn ăn nhà cấp 4',
    settingDnaVi: 'Nhà cấp 4 nông thôn, bàn ăn đá trắng vân xám, mâm cơm, tivi treo tường',
    settingDnaEn: 'rural Vietnamese single-story house dining area with white-and-gray marble dining table and wall-mounted television',
    lightingTimeEn: 'Soft midday daylight',
    keyPropsEn: 'marble dining table, meal tray',
    colorPaletteEn: 'warm ivory, oak',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    schemaVersion: SCHEMA_VERSION
  };

  const clusterFrames: CleanSceneFrame[] = [
    {
      id: 's1a',
      kind: 'scene',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      label: 'Cảnh 1A',
      aspectRatio: '9:16',
      cameraAngle: 'establishing_wide',
      locationId: 'LOC_04',
      charactersPresent: ['CHAR_15', 'CHAR_16', 'CHAR_17'],
      basePromptEn: 'CHAR_16 points at the kitchen while CHAR_15 and CHAR_17 sit at the dining table.',
      cleanPrompt: 'CHAR_16 points at the kitchen while CHAR_15 and CHAR_17 sit at the dining table.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'Static wide',
        motionPromptEn: 'CHAR_16 leans forward across the dining table.',
        cleanMotionPrompt: 'CHAR_16 leans forward across the dining table.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Đàn bà xuống bếp ngồi.',
        excludedFields: []
      }
    },
    {
      id: 's2b',
      kind: 'scene',
      sceneNumber: 2,
      shotCode: '2B',
      isSceneAnchor: false,
      label: 'Cảnh 2B',
      aspectRatio: '9:16',
      cameraAngle: 'medium_two_shot',
      locationId: 'LOC_04',
      charactersPresent: ['CHAR_15', 'CHAR_17'],
      basePromptEn: 'CHAR_15 looks calmly at CHAR_17.',
      cleanPrompt: 'CHAR_15 looks calmly at CHAR_17.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'Gentle push-in',
        motionPromptEn: 'CHAR_15 calmly speaks beside CHAR_17.',
        cleanMotionPrompt: 'CHAR_15 calmly speaks beside CHAR_17.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_15',
        spokenLineVi: 'Em cũng là người trong nhà này.',
        excludedFields: []
      }
    },
    {
      id: 's3c',
      kind: 'scene',
      sceneNumber: 3,
      shotCode: '3C',
      isSceneAnchor: false,
      label: 'Cảnh 3C',
      aspectRatio: '9:16',
      cameraAngle: 'closeup_reaction',
      locationId: 'LOC_04',
      charactersPresent: ['CHAR_17'],
      basePromptEn: 'CHAR_17 sits silently thinking.',
      cleanPrompt: 'CHAR_17 sits silently thinking.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 4,
        cameraMovement: 'Static hold',
        motionPromptEn: 'CHAR_17 lowers his chopsticks slowly.',
        cleanMotionPrompt: 'CHAR_17 lowers his chopsticks slowly.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_17',
        spokenLineVi: 'Mình ra ở riêng.',
        excludedFields: []
      }
    },
    {
      id: 's3d',
      kind: 'scene',
      sceneNumber: 3,
      shotCode: '3D',
      isSceneAnchor: false,
      label: 'Cảnh 3D',
      aspectRatio: '9:16',
      cameraAngle: 'closeup_reaction',
      locationId: 'LOC_04',
      charactersPresent: ['CHAR_17'],
      basePromptEn: 'CHAR_17 continues speaking firmly.',
      cleanPrompt: 'CHAR_17 continues speaking firmly.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 4,
        cameraMovement: 'Subtle push-in',
        motionPromptEn: 'CHAR_17 lifts his gaze steadily.',
        cleanMotionPrompt: 'CHAR_17 lifts his gaze steadily.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_17',
        spokenLineVi: 'Anh quyết rồi.',
        excludedFields: []
      }
    },
    {
      id: 's4a',
      kind: 'scene',
      sceneNumber: 4,
      shotCode: '4A',
      isSceneAnchor: false,
      label: 'Cảnh 4A',
      aspectRatio: '9:16',
      cameraAngle: 'reverse_shot',
      locationId: 'LOC_04',
      charactersPresent: ['CHAR_16'],
      basePromptEn: 'Reverse shot of CHAR_16 glaring angrily.',
      cleanPrompt: 'Reverse shot of CHAR_16 glaring angrily.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 4,
        cameraMovement: 'Static',
        motionPromptEn: 'CHAR_16 slams the table.',
        cleanMotionPrompt: 'CHAR_16 slams the table.',
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Đi đi!',
        excludedFields: []
      }
    },
    {
      id: 's5a',
      kind: 'scene',
      sceneNumber: 5,
      shotCode: '5A',
      isSceneAnchor: true,
      label: 'Cảnh 5A',
      aspectRatio: '9:16',
      cameraAngle: 'establishing_wide',
      locationId: 'LOC_05',
      charactersPresent: ['CHAR_15', 'CHAR_17'],
      basePromptEn: 'CHAR_15 and CHAR_17 step onto the porch outside the closed wooden main door.',
      cleanPrompt: 'CHAR_15 and CHAR_17 step onto the porch outside the closed wooden main door.',
      excludedFields: [],
      videoPrompt: {
        durationSec: 5,
        cameraMovement: 'Slow pull-back',
        motionPromptEn: 'CHAR_15 holds CHAR_17 hand on the porch.',
        cleanMotionPrompt: 'CHAR_15 holds CHAR_17 hand on the porch.',
        speechMode: 'silent',
        spokenLineVi: '',
        excludedFields: []
      }
    }
  ];

  // resolvePreviousShotAnchor rules
  assert.equal(resolvePreviousShotAnchor(clusterFrames[4], clusterFrames), null, 'reverse_shot must not chain previous shot');
  assert.equal(resolvePreviousShotAnchor(clusterFrames[5], clusterFrames), null, 'Cannot cross LOC_04 -> LOC_05');
  assert.equal(resolvePreviousShotAnchor(clusterFrames[3], clusterFrames)?.shotCode, '3C');

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm',
    frames: clusterFrames,
    characters: [mai, phong, tuan],
    channelLocations: [loc04, loc05],
    styleLock: urbanStyleLock,
    aspectRatio: '9:16',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync',
    chainPreviousShot: true
  });

  // Hard cap <= 3 & no STYLE_LOCK image on ANY shot
  for (const shot of pack.shots) {
    assert.ok(shot.flowRecipe.ingredients.length <= 3, `${shot.shotCode} exceeded 3 Ingredients`);
    assert.ok(!shot.flowRecipe.ingredients.some((i) => i.kind === 'style'), `${shot.shotCode} must drop STYLE_LOCK image`);
    assert.doesNotMatch(shot.imagePromptEn, /urban home interiors/i, `${shot.shotCode} must strip urban style on rural/porch LOC`);
    assert.equal((shot.imagePromptEn.match(/MASTER STYLE & COLOR LOCK:/g) || []).length, 1, `${shot.shotCode} must have exactly 1 Style Lock block`);
    assert.ok(shot.motionPromptEn.includes(VEO3_SHORT_STYLE_ANCHOR_EN), `${shot.shotCode} Veo 3 prompt must use exact short anchor sentence`);
    assert.doesNotMatch(shot.motionPromptEn, /authentic natural skin textures across every single frame/i, `${shot.shotCode} Veo 3 prompt must drop full Style Lock`);
  }

  // Shot 1A Master: dùng chung tiêu chí lượt thoại cao nhất với COVER (CHAR_17 có 2 lượt ở 3C/3D, CHAR_16 speaker 1A có 1 lượt)
  assert.equal(pack.shots[0].flowRecipe.flowMode, 'ingredients_to_video');
  assert.deepEqual(pack.shots[0].flowRecipe.ingredients.map((i) => i.code), ['CHAR_16', 'CHAR_17', 'LOC_04']);
  assert.match(pack.shots[0].flowRecipe.instructionVi, /CHAR_15/);

  // Shot 2B Child 2-person sharing cluster anchor 1A: [ANCHOR_1A, CHAR_15, CHAR_17] (no LOC_04)
  assert.equal(pack.shots[1].flowRecipe.flowMode, 'ingredients_to_video');
  assert.deepEqual(pack.shots[1].flowRecipe.ingredients.map((i) => i.code), ['ANCHOR_1A', 'CHAR_15', 'CHAR_17']);

  // Shot 3C Child 1-person sharing cluster anchor 1A: [ANCHOR_1A, CHAR_17]
  assert.equal(pack.shots[2].flowRecipe.flowMode, 'ingredients_to_video');
  assert.deepEqual(pack.shots[2].flowRecipe.ingredients.map((i) => i.code), ['ANCHOR_1A', 'CHAR_17']);

  // Shot 3D Continuous adjacent same loc + same char + same angle -> frames_to_video
  assert.equal(pack.shots[3].flowRecipe.flowMode, 'frames_to_video');
  assert.deepEqual(pack.shots[3].flowRecipe.ingredients.map((i) => i.code), ['PREV_3C', 'CHAR_17']);

  // Shot 4A reverse_shot -> ingredients_to_video with ANCHOR_1A
  assert.equal(pack.shots[4].flowRecipe.flowMode, 'ingredients_to_video');
  assert.deepEqual(pack.shots[4].flowRecipe.ingredients.map((i) => i.code), ['ANCHOR_1A', 'CHAR_16']);

  // Shot 5A new location LOC_05 -> Master shot [CHAR_15, CHAR_17, LOC_05], no previousShotCode
  assert.equal(pack.shots[5].flowRecipe.flowMode, 'ingredients_to_video');
  assert.equal(pack.shots[5].previousShotCode, null);
  assert.deepEqual(pack.shots[5].flowRecipe.ingredients.map((i) => i.code), ['CHAR_15', 'CHAR_17', 'LOC_05']);

  // Dynamic upper_outfit in DIALOGUE & LIP-SYNC and LISTENER LOCK
  assert.match(pack.shots[0].motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_16 \(Phong, white tank top\)/);
  assert.match(pack.shots[0].motionPromptEn, /LISTENER LOCK: CHAR_15 \(Mai, dusty-pink blouse\), CHAR_17 \(Tuấn, navy-blue t-shirt\)/);
  assert.match(pack.shots[1].motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_15 \(Mai, dusty-pink blouse\)/);
  assert.match(pack.shots[1].motionPromptEn, /LISTENER LOCK: CHAR_17 \(Tuấn, navy-blue t-shirt\)/);

  // Unit check direct call to buildGoogleFlowIngredientRecipe with 3+ chars & styleLock enabled
  const directRecipe = buildGoogleFlowIngredientRecipe({
    matchedCharacters: [mai, phong, tuan],
    matchedLocation: { id: 'LOC_04', nameVi: 'Phòng khách', settingDnaEn: 'dining room', lightingTimeEn: 'daylight' },
    styleLock: urbanStyleLock
  });
  assert.equal(directRecipe.ingredients.length, 3);
  assert.ok(!directRecipe.ingredients.some((i) => i.kind === 'style'));
});

test('5 real-world bug fixes: exact Mai/Tuấn parse & legacy repair, male pronoun elimination, 3F/4C framing sync, \\n\\n + Part 3/LOC_05 style strip + no curtains + marble table, emotion priority, and 1A opposing pair', () => {
  // 1a. Parse exact verbatim Mai & Tuấn strings with (age, role) parens
  const parsed = parseRawScreenplay({
    rawText: [
      'Tên video: Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
      'NHÂN VẬT:',
      '- Mai (28 tuổi, vợ): khuôn mặt hiền lành có nét khắc khổ, tóc đen dài buộc thấp đơn giản, mặc áo kiểu hồng đất tay bồng đã cũ, tay áo hơi nhăn và quần vải ống suông xám tro giản dị, dép quai hậu be nhạt đã sờn.',
      '- Phong (30 tuổi, chồng): mặc áo ba lỗ trắng.',
      '- Tuấn (29 tuổi, em trai chồng): mặc áo phông xanh than dáng rộng.',
      'CẢNH 1:',
      '- Mai: Anh ơi.'
    ].join('\n'),
    existingCharacters: [],
    existingLocations: [],
    channelId: 'ch_1',
    ownerId: 'uid_1',
    itemId: 'item_1'
  });
  const pMai = parsed.characters.find((c) => c.name === 'Mai')!;
  const pTuan = parsed.characters.find((c) => c.name === 'Tuấn')!;
  assert.equal(pMai.detectedGender, 'female');
  assert.equal(pMai.detectedAge, 28);
  assert.match(pMai.visualDnaEn, /28-year-old Vietnamese woman/i);
  assert.match(pMai.visualDnaEn, /gentle kind face/i);
  assert.match(pMai.visualDnaEn, /weathered humble features/i);
  assert.doesNotMatch(pMai.visualDnaEn, /stern sharp facial features/i);
  assert.match(pMai.visualDnaEn, /low tied black hair/i);
  assert.match(pMai.defaultOutfitEn, /worn dusty-pink puff-sleeve blouse/i);
  assert.match(pMai.defaultOutfitEn, /worn pale-beige sandals/i);
  assert.equal(pTuan.detectedGender, 'male');
  assert.equal(pTuan.detectedAge, 29);
  assert.match(pTuan.defaultOutfitEn, /loose navy-blue t-shirt/i);

  // 1b. Legacy saved records (Mai only gray trousers + conflicting face, Tuấn only t-shirt, LOC_04 dirty title)
  const legacyMai: ChannelCharacter = {
    id: 'c_mai',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_15',
    name: 'Mai',
    roleVi: 'Vợ, 28 tuổi',
    visualDnaVi:
      'khuôn mặt hiền lành có nét khắc khổ, tóc đen dài buộc thấp đơn giản, mặc áo kiểu hồng đất tay bồng đã cũ, tay áo hơi nhăn và quần vải ống suông xám tro giản dị, dép quai hậu be nhạt đã sờn.',
    visualDnaEn: '28-year-old Vietnamese woman, gentle kind face, stern sharp facial features',
    defaultOutfitEn: 'gray fabric trousers',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };
  const legacyPhong: ChannelCharacter = {
    id: 'c_phong',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_16',
    name: 'Phong',
    roleVi: 'Chồng, 30 tuổi',
    visualDnaVi: 'nam 30 tuổi, gia trưởng, mặc áo ba lỗ trắng',
    visualDnaEn: '30-year-old Vietnamese man, stern expression',
    defaultOutfitEn: 'white sleeveless tank top, gray shorts',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };
  const legacyTuan: ChannelCharacter = {
    id: 'c_tuan',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_17',
    name: 'Tuấn',
    roleVi: 'Em trai chồng, 29 tuổi',
    visualDnaVi: 'nam 29 tuổi, mặc áo phông xanh than dáng rộng',
    visualDnaEn: '29-year-old Vietnamese man',
    defaultOutfitEn: 't-shirt, dark jeans',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };

  const legacyLoc04: ChannelLocation = {
    id: 'l_04',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_04',
    nameVi: 'Phòng khách gia đình (Cảnh 5: Hiên trước cửa chính)',
    settingDnaVi: 'Phòng khách nhà cấp 4 nông thôn, bàn ăn đá trắng vân xám chân đồng, mâm cơm, tivi bật, tủ gỗ gần cửa',
    settingDnaEn: '',
    lightingTimeEn: '',
    keyPropsEn: '',
    colorPaletteEn: 'warm natural wood, white marble',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };
  const legacyLoc05: ChannelLocation = {
    id: 'l_05',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_05',
    nameVi: 'Hiên trước cửa chính',
    settingDnaVi: 'hiên ngoài cửa chính đã khép, Trưa cuối tuần',
    settingDnaEn: '',
    lightingTimeEn: '',
    keyPropsEn: '',
    colorPaletteEn: '',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };

  const styleLock: ChannelStyleLock = {
    enabled: true,
    styleNameVi: 'Phim gia đình Việt',
    visualStyleEn:
      'Photorealistic contemporary Vietnamese family TV drama set in authentic middle-class Vietnamese urban home interiors with warm wooden dining furniture and tidy lived-in Vietnamese kitchen and living room details',
    cameraLensEn: '35mm cinema lens, natural eye-level perspective',
    lightingColorGradeEn: 'soft natural household interior lighting, balanced warm film grade',
    negativeStyleEn: 'cartoon, anime',
    updatedAt: '2026-01-01T00:00:00Z'
  };

  const makeFrame = (overrides: Partial<CleanSceneFrame>): CleanSceneFrame => ({
    id: overrides.shotCode || 'f1',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    label: overrides.shotCode || '1A',
    aspectRatio: '16:9',
    basePromptEn: '',
    cleanPrompt: '',
    charactersPresent: [],
    locationId: 'LOC_04',
    cameraAngle: 'establishing_wide',
    isSceneAnchor: false,
    excludedFields: [],
    videoPrompt: null,
    ...overrides
  });

  const frames: CleanSceneFrame[] = [
    makeFrame({
      id: 'f_1A',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      cameraAngle: 'establishing_wide',
      charactersPresent: ['CHAR_15', 'CHAR_17', 'CHAR_16'],
      basePromptEn:
        'Wide establishing shot, CHAR_16 sits with the lit television directly behind her in the background, Photorealistic contemporary Vietnamese family TV drama, natural film grain, balanced headroom and clear lower frame for 1 to 3 characters, clean composition',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 gestures sharply across the table.',
        cleanMotionPrompt: 'CHAR_16 gestures sharply across the table.',
        charactersPresent: ['CHAR_15', 'CHAR_17', 'CHAR_16'],
        excludedFields: [],
        cameraMovement: 'static tripod',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Mâm này chỉ đàn ông ngồi thôi!'
      }
    }),
    makeFrame({
      id: 'f_2B',
      sceneNumber: 2,
      shotCode: '2B',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_17', 'CHAR_15'],
      basePromptEn: 'Medium shot, CHAR_17 siding with her older brother at the table',
      videoPrompt: {
        motionPromptEn: 'CHAR_17 looks away, siding with her older brother.',
        cleanMotionPrompt: 'CHAR_17 looks away, siding with her older brother.',
        charactersPresent: ['CHAR_17', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_17',
        spokenLineVi: 'Anh em nói đúng đấy chị ạ.'
      }
    }),
    makeFrame({
      id: 'f_2G',
      sceneNumber: 2,
      shotCode: '2G',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_16'],
      basePromptEn: 'CHAR_16 slammed her hand on the table angrily',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 slammed her hand on the table angrily.',
        cleanMotionPrompt: 'CHAR_16 slammed her hand on the table angrily.',
        charactersPresent: ['CHAR_16'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Cô im đi!'
      }
    }),
    makeFrame({
      id: 'f_3F',
      sceneNumber: 3,
      shotCode: '3F',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'CHAR_15 pushes the rice bowl aside and turns toward the door to grab her bag'
    }),
    makeFrame({
      id: 'f_3G',
      sceneNumber: 3,
      shotCode: '3G',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_16'],
      basePromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        cleanMotionPrompt: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        charactersPresent: ['CHAR_16'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Bước ra khỏi nhà này đừng quay lại!'
      }
    }),
    makeFrame({
      id: 'f_4C',
      sceneNumber: 4,
      shotCode: '4C',
      cameraAngle: 'medium_wide',
      charactersPresent: ['CHAR_15', 'CHAR_16'],
      basePromptEn: 'Medium wide shot, CHAR_15 opens the door while CHAR_16 remains seated'
    }),
    makeFrame({
      id: 'f_5A',
      sceneNumber: 5,
      shotCode: '5A',
      isSceneAnchor: true,
      locationId: 'LOC_05',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'Medium shot, CHAR_15 steps onto the quiet porch outside'
    })
  ];

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm',
    frames,
    characters: [legacyMai, legacyPhong, legacyTuan],
    channelLocations: [legacyLoc04, legacyLoc05],
    styleLock,
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync'
  });

  // 1. Legacy repair verified in Part 1 & Veo 3
  assert.match(pack.sectionTexts.part1Characters, /worn dusty-pink puff-sleeve blouse/i);
  assert.match(pack.sectionTexts.part1Characters, /low tied black hair/i);
  assert.match(pack.sectionTexts.part1Characters, /worn pale-beige sandals/i);
  assert.doesNotMatch(pack.sectionTexts.part1Characters, /soft ivory cotton blouse with clean collar/i);
  assert.doesNotMatch(pack.sectionTexts.part1Characters, /stern sharp facial features/i);
  assert.match(pack.sectionTexts.part1Characters, /loose navy-blue t-shirt/i);
  assert.match(pack.shots[0].motionPromptEn, /CHAR_15 \(Mai, dusty-pink blouse\)/i);

  // 2. Part 2 LOC_04 clean title, no window curtains fallback, exact marble table phrasing
  assert.doesNotMatch(pack.sectionTexts.part2Locations, /\(Cảnh 5: Hiên trước cửa chính\)/i);
  assert.doesNotMatch(pack.sectionTexts.part2Locations, /filtering through sheer window curtains/i);
  assert.match(pack.sectionTexts.part2Locations, /white marble dining table with gray veins and gold-bronze legs/i);

  // 3. Part 3 & LOC_05 / 5A strip mismatched urban / indoor dining furniture style clauses
  assert.doesNotMatch(pack.sectionTexts.part3StyleLock, /urban home interiors/i);
  const shot5A = pack.shots.find((s) => s.shotCode === '5A')!;
  assert.doesNotMatch(shot5A.imagePromptEn, /warm wooden dining furniture/i);
  assert.doesNotMatch(shot5A.imagePromptEn, /kitchen and living room details/i);
  assert.doesNotMatch(shot5A.imagePromptEn, /household interior lighting/i);

  // 4. Male pronoun leaks eliminated in BOTH Keyframe & Motion Prompt
  const shot1A = pack.shots.find((s) => s.shotCode === '1A')!;
  const shot2B = pack.shots.find((s) => s.shotCode === '2B')!;
  const shot2G = pack.shots.find((s) => s.shotCode === '2G')!;
  const shot3G = pack.shots.find((s) => s.shotCode === '3G')!;
  assert.match(shot1A.imagePromptEn, /directly behind the table in the background/i);
  assert.match(shot2B.imagePromptEn, /siding with his older brother/i);
  assert.match(shot2B.motionPromptEn, /siding with his older brother/i);
  assert.match(shot2G.imagePromptEn, /CHAR_16 slammed his hand on the table/i);
  assert.match(shot2G.motionPromptEn, /CHAR_16 slammed his hand on the table/i);
  assert.match(shot3G.imagePromptEn, /CHAR_16 gritted his teeth, his hands clenched tightly/i);
  assert.match(shot3G.motionPromptEn, /CHAR_16 gritted his teeth, his hands clenched tightly/i);

  // 5. Part 4 keeps \n\n breaks and removes duplicate TV drama style inside SCENE & ACTION
  assert.match(shot1A.imagePromptEn, /\n\nCHARACTERS IN FRAME/);
  assert.match(shot1A.imagePromptEn, /\n\nLOCKED ENVIRONMENT/);
  assert.match(shot1A.imagePromptEn, /\n\nCAMERA & BLOCKING/);
  assert.match(shot1A.imagePromptEn, /\n\nMASTER STYLE & COLOR LOCK/);
  assert.match(shot1A.imagePromptEn, /\n\nADDITIONAL AVOID RULES/);
  const sceneActionPart = shot1A.imagePromptEn.split('\n\nCHARACTERS IN FRAME')[0];
  assert.doesNotMatch(sceneActionPart, /balanced headroom and clear lower frame for 1 to 3 characters/i);

  // 6. 3F SILENT framing lifted & 4C CAMERA & BLOCKING synced to medium_wide
  assert.equal(
    enforceFramingRulesForShot({
      cameraAngle: 'closeup_reaction',
      isSilent: true,
      stageDirectionVi: 'đẩy bát cơm, quay người đi ra cửa lấy túi',
      presentCount: 1,
      sceneParticipantCount: 3
    }),
    'medium_wide'
  );
  const shot4C = pack.shots.find((s) => s.shotCode === '4C')!;
  assert.match(shot4C.imagePromptEn, /CAMERA & BLOCKING:\nFraming: Medium-wide shot/i);
  assert.doesNotMatch(shot4C.imagePromptEn, /Waist-up medium group shot/i);

  // 7. Emotion priority (bức xúc, chua chát, châm biếm) & 1A primary opposing pair Ingredients
  const emo1D = mapStageDirectionAndEmotionToEnglish('', 'bức xúc, tủi thân');
  assert.notEqual(emo1D.emotionEn, 'sorrowful and heartfelt');
  assert.equal(emo1D.emotionEn, 'frustrated and indignant');
  const emo2C = mapStageDirectionAndEmotionToEnglish('', 'chua chát, châm biếm, điềm tĩnh');
  assert.notEqual(emo2C.emotionEn, 'calm and gentle');
  assert.equal(emo2C.emotionEn, 'bitter and sarcastic');

  // 1A Ingredients prioritize primary opposing pair (CHAR_16 + CHAR_15 + LOC_04), omitting secondary CHAR_17
  assert.deepEqual(
    shot1A.flowRecipe.ingredients.map((i) => i.code),
    ['CHAR_16', 'CHAR_15', 'LOC_04']
  );

  // Direct normalizePronounsByCast check on mixed-cast 2B clause
  assert.equal(
    normalizePronounsByCast(
      'CHAR_17 siding with her older brother',
      ['CHAR_17', 'CHAR_15'],
      [legacyMai, legacyPhong, legacyTuan],
      'CHAR_17'
    ),
    'CHAR_17 siding with his older brother'
  );
});

test('86. Round-2 regression: Part 4 outfit/face re-sync, standalone tone_en male pronouns, LOC_04 marble upgrade, LOC_05 porch lighting & commas, 1A opposing pair & stale 4C framing', () => {
  const makeChar = (overrides: Partial<ChannelCharacter> & Pick<ChannelCharacter, 'id' | 'code' | 'name'>): ChannelCharacter => ({
    ownerId: 'u1',
    channelId: 'ch1',
    roleVi: '',
    visualDnaVi: '',
    visualDnaEn: '',
    defaultOutfitEn: '',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    voiceAccentVi: 'Miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    voiceStyleVi: '',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    ...overrides
  });
  const makeFrame = (overrides: Partial<CleanSceneFrame>): CleanSceneFrame => ({
    id: overrides.shotCode || 'r2_f',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    label: overrides.shotCode || '1A',
    aspectRatio: '16:9',
    basePromptEn: '',
    cleanPrompt: '',
    charactersPresent: [],
    locationId: 'LOC_04',
    cameraAngle: 'establishing_wide',
    isSceneAnchor: false,
    excludedFields: [],
    videoPrompt: null,
    ...overrides
  });

  const legacyMai = makeChar({
    id: 'c_15',
    code: 'CHAR_15',
    name: 'Mai',
    roleVi: 'Vợ',
    visualDnaVi:
      'Người phụ nữ 28 tuổi, khuôn mặt hiền lành có nét khắc khổ, tóc đen dài buộc thấp, mặc áo kiểu hồng đất tay bồng đã cũ, quần vải ống suông xám tro, dép quai hậu be nhạt đã sờn',
    visualDnaEn: '28-year-old Vietnamese woman, gentle kind face, stern sharp facial features',
    defaultOutfitEn: 'gray fabric trousers',
    signaturePropsEn: ''
  });
  const legacyPhong = makeChar({
    id: 'c_16',
    code: 'CHAR_16',
    name: 'Phong',
    roleVi: 'Chồng',
    visualDnaVi: 'Người đàn ông 32 tuổi, gương mặt gia trưởng, mặc áo sơ mi trắng',
    visualDnaEn: '32-year-old Vietnamese man, stern paternalistic face',
    defaultOutfitEn: 'white button-up shirt',
    signaturePropsEn: ''
  });
  const legacyTuan = makeChar({
    id: 'c_17',
    code: 'CHAR_17',
    name: 'Tuấn',
    roleVi: 'Em trai chồng',
    visualDnaVi: 'Người đàn ông 29 tuổi, mặc áo phông xanh than dáng rộng',
    visualDnaEn: '29-year-old Vietnamese man, smug smirk',
    defaultOutfitEn: 't-shirt',
    signaturePropsEn: ''
  });

  const loc04GenericMarble: ChannelLocation = {
    id: 'loc_04_m',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_04',
    nameVi: 'Phòng khách kiêm phòng ăn nhà cấp 4 (Cảnh 5: Hiên trước cửa chính)',
    settingDnaVi: 'Phòng khách kiêm phòng ăn, nổi bật bàn ăn đá trắng vân xám chân đồng',
    settingDnaEn: 'modest Vietnamese dining room with modern family dining table and ceramic tiled floors',
    lightingTimeEn: 'Soft diffused natural window daylight balanced with warm practical household interior lighting',
    keyPropsEn: '',
    colorPaletteEn: 'warm beige, light gray',
    negativeTraitsEn: '',
    isLocked: false,
    createdAt: '',
    updatedAt: ''
  };
  const loc05PorchDirty: ChannelLocation = {
    id: 'loc_05_p',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_05',
    nameVi: 'Hiên trước cửa chính',
    settingDnaVi: 'Hiên trước cửa chính ngoài trời, nền gạch men',
    settingDnaEn: 'modest front porch outside main entrance with ceramic tiled floors,, practical everyday Vietnamese attire',
    lightingTimeEn: 'Soft diffused natural window daylight balanced with warm practical household interior lighting, consistent white balance',
    keyPropsEn: '',
    colorPaletteEn: 'soft daylight neutral',
    negativeTraitsEn: '',
    isLocked: false,
    createdAt: '',
    updatedAt: ''
  };

  const styleLock: ChannelStyleLock = {
    enabled: true,
    styleNameVi: 'Rural Drama',
    visualStyleEn:
      'Photorealistic contemporary Vietnamese family TV drama, warm wooden dining furniture, tidy lived-in Vietnamese kitchen and living room details, Soft diffused natural window daylight balanced with warm practical household interior lighting, consistent white balance',
    cameraLensEn: '50mm natural lens',
    lightingColorGradeEn: 'Soft diffused natural window daylight balanced with warm practical household interior lighting',
    negativeStyleEn: 'text, watermark',
    updatedAt: '2026-01-01T00:00:00Z'
  };

  const frames: CleanSceneFrame[] = [
    makeFrame({
      id: 'r2_1A',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      locationId: 'LOC_04',
      cameraAngle: 'medium_wide',
      charactersPresent: ['CHAR_15', 'CHAR_16', 'CHAR_17'],
      basePromptEn:
        'Medium wide shot, CHAR_15 (28-year-old Vietnamese woman, gentle kind face, stern sharp facial features, wearing gray fabric trousers) stands holding dishes beside CHAR_16 (32-year-old Vietnamese man) with the lit television directly behind her in the background, while CHAR_17 (29-year-old Vietnamese man, wearing t-shirt) watches',
      videoPrompt: {
        motionPromptEn: 'CHAR_17 glances toward CHAR_15 at the table.',
        cleanMotionPrompt: 'CHAR_17 glances toward CHAR_15 at the table.',
        charactersPresent: ['CHAR_15', 'CHAR_16', 'CHAR_17'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        // Cố tình để em trai chồng làm speakerCode ở 1A để test ưu tiên cặp đối lập chính
        speakerCode: 'CHAR_17',
        spokenLineVi: 'Mâm này hết chỗ rồi chị ơi.'
      }
    }),
    makeFrame({
      id: 'r2_2B',
      sceneNumber: 2,
      shotCode: '2B',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_17', 'CHAR_15'],
      basePromptEn: 'CHAR_17 (29-year-old Vietnamese man, wearing t-shirt) smirks, siding with her older brother',
      videoPrompt: {
        motionPromptEn: 'CHAR_17 speaks mockingly, siding with her older brother.',
        cleanMotionPrompt: 'CHAR_17 speaks mockingly, siding with her older brother.',
        charactersPresent: ['CHAR_17', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_17',
        deliveryToneEn: 'smug, siding with her older brother',
        spokenLineVi: 'Đúng đấy, anh tôi nói có sai đâu!'
      }
    }),
    makeFrame({
      id: 'r2_2G',
      sceneNumber: 2,
      shotCode: '2G',
      locationId: 'LOC_04',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_16', 'CHAR_15'],
      basePromptEn: 'CHAR_16 slammed her hand on the table and jumped up glaring at CHAR_15',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 slammed her hand on the table and jumped up.',
        cleanMotionPrompt: 'CHAR_16 slammed her hand on the table and jumped up.',
        charactersPresent: ['CHAR_16', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Cô im đi!'
      }
    }),
    makeFrame({
      id: 'r2_3G',
      sceneNumber: 3,
      shotCode: '3G',
      locationId: 'LOC_04',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_16', 'CHAR_15'],
      basePromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table across from CHAR_15',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        cleanMotionPrompt: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        charactersPresent: ['CHAR_16', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Bước ra khỏi nhà tôi!'
      }
    }),
    makeFrame({
      id: 'r2_4C',
      sceneNumber: 4,
      shotCode: '4C',
      locationId: 'LOC_04',
      // Cố tình lưu cameraAngle cũ là medium_two_shot trong DB dù basePromptEn là Medium wide shot
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_15', 'CHAR_16'],
      basePromptEn: 'Medium wide shot, CHAR_15 walks toward the doorway past CHAR_16'
    }),
    makeFrame({
      id: 'r2_5A',
      sceneNumber: 5,
      shotCode: '5A',
      isSceneAnchor: true,
      locationId: 'LOC_05',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'Medium shot, CHAR_15 steps out onto the front porch'
    })
  ];

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Round 2 fixes',
    frames,
    characters: [legacyMai, legacyPhong, legacyTuan],
    channelLocations: [loc04GenericMarble, loc05PorchDirty],
    styleLock,
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync'
  });

  const shot1A = pack.shots.find((s) => s.shotCode === '1A')!;
  const shot2B = pack.shots.find((s) => s.shotCode === '2B')!;
  const shot2G = pack.shots.find((s) => s.shotCode === '2G')!;
  const shot3G = pack.shots.find((s) => s.shotCode === '3G')!;
  const shot4C = pack.shots.find((s) => s.shotCode === '4C')!;
  const shot5A = pack.shots.find((s) => s.shotCode === '5A')!;

  // Bug 1: Part 4 CHARACTERS IN FRAME & SCENE & ACTION synced with Part 1
  assert.match(shot1A.imagePromptEn, /worn dusty-pink puff-sleeve blouse, gray fabric trousers/i);
  assert.match(shot1A.imagePromptEn, /low tied black hair/i);
  assert.match(shot1A.imagePromptEn, /worn pale-beige sandals/i);
  assert.match(shot1A.imagePromptEn, /loose navy-blue t-shirt/i);
  assert.doesNotMatch(shot1A.imagePromptEn, /stern sharp facial features/i);
  const sceneAction1A = shot1A.imagePromptEn.split('\n\nCHARACTERS IN FRAME')[0];
  assert.match(sceneAction1A, /worn dusty-pink puff-sleeve blouse/i);
  assert.match(sceneAction1A, /loose navy-blue t-shirt/i);
  assert.doesNotMatch(sceneAction1A, /stern sharp facial features/i);

  // Bug 2: Male pronoun leaks fixed in 1A, 2B (including standalone tone_en in DIALOGUE!), 2G, 3G + explicit gender field
  assert.match(shot1A.imagePromptEn, /directly behind the table in the background/i);
  assert.match(shot2B.imagePromptEn, /siding with his older brother/i);
  assert.match(shot2B.motionPromptEn, /siding with his older brother/i);
  assert.doesNotMatch(shot2B.motionPromptEn, /siding with her older brother/i);
  assert.match(shot2G.imagePromptEn, /CHAR_16 slammed his hand on the table/i);
  assert.match(shot2G.motionPromptEn, /CHAR_16 slammed his hand on the table/i);
  assert.match(shot3G.imagePromptEn, /CHAR_16 gritted his teeth, his hands clenched tightly/i);
  assert.match(shot3G.motionPromptEn, /CHAR_16 gritted his teeth, his hands clenched tightly/i);
  assert.equal(
    normalizePronounsByCast(
      'siding with her older brother',
      ['CHAR_99'],
      [{ code: 'CHAR_99', name: 'Anh X', gender: 'nam' }],
      'CHAR_99'
    ),
    'siding with his older brother'
  );

  // Bug 3: Part 2 LOC_04 upgraded to white marble dining table + warm wooden dining furniture stripped
  assert.match(pack.sectionTexts.part2Locations, /white marble dining table with gray veins and gold-bronze legs/i);
  assert.doesNotMatch(shot1A.imagePromptEn, /warm wooden dining furniture/i);

  // Bug 4: LOC_05 / 5A porch lighting complete (no truncated warm practical, no window daylight, no double commas)
  assert.doesNotMatch(pack.sectionTexts.part2Locations, /,,/);
  assert.doesNotMatch(shot5A.imagePromptEn, /,,/);
  assert.doesNotMatch(shot5A.imagePromptEn, /warm practical(?=[,.;]|$)/i);
  assert.doesNotMatch(shot5A.imagePromptEn, /window daylight/i);
  assert.match(shot5A.imagePromptEn, /Soft natural outdoor daylight and gentle shade under porch eaves/i);

  // Bug 5: 1A Master still picks primary opposing pair by dialogue turns even if CHAR_17 is speakerCode; 4C CAMERA & BLOCKING synced to medium_wide
  assert.deepEqual(
    shot1A.flowRecipe.ingredients.map((i) => i.code),
    ['CHAR_16', 'CHAR_15', 'LOC_04']
  );
  assert.match(shot4C.imagePromptEn, /CAMERA & BLOCKING:\nFraming: Medium-wide shot/i);
  assert.doesNotMatch(shot4C.imagePromptEn, /Waist-up medium group shot/i);
});

test('87. Root-cause fixes: male chars mentioning vợ/mẹ stay male, identity fallback, neutral TV behind table, dialogue-turn 1A opposing pair, and marble table with comma in LOC_04 Part 2', () => {
  const makeChar = (overrides: Partial<ChannelCharacter> & Pick<ChannelCharacter, 'id' | 'code' | 'name'>): ChannelCharacter => ({
    ownerId: 'u1',
    channelId: 'ch1',
    roleVi: '',
    visualDnaVi: '',
    visualDnaEn: '',
    defaultOutfitEn: '',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    voiceAccentVi: 'Miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    voiceStyleVi: '',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    ...overrides
  });
  const makeFrame = (overrides: Partial<CleanSceneFrame>): CleanSceneFrame => ({
    id: overrides.shotCode || 'r3_f',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    label: overrides.shotCode || '1A',
    aspectRatio: '16:9',
    basePromptEn: '',
    cleanPrompt: '',
    charactersPresent: [],
    locationId: 'LOC_04',
    cameraAngle: 'establishing_wide',
    isSceneAnchor: false,
    excludedFields: [],
    videoPrompt: null,
    ...overrides
  });

  // Cố tình mô tả CHAR_16 và CHAR_17 có nhắc tới "vợ"/"mẹ" trong roleVi & visualDnaVi (root cause cũ khiến explicitFemale thắng!)
  const charMai = makeChar({
    id: 'r3_15',
    code: 'CHAR_15',
    name: 'Mai',
    roleVi: 'Nhân vật chính',
    visualDnaVi: 'Người phụ nữ 28 tuổi hiền lành',
    visualDnaEn: '28-year-old Vietnamese woman, gentle kind face',
    defaultOutfitEn: 'worn dusty-pink puff-sleeve blouse, gray fabric trousers'
  });
  const charPhong = makeChar({
    id: 'r3_16',
    code: 'CHAR_16',
    name: 'Phong',
    roleVi: 'Chồng gia trưởng, hay mắng vợ',
    visualDnaVi: 'Người đàn ông 32 tuổi, hay bắt nạt vợ trước mặt cả nhà',
    visualDnaEn: '32-year-old Vietnamese man, glaring at his wife with stern brows',
    defaultOutfitEn: 'white button-up shirt'
  });
  const charTuan = makeChar({
    id: 'r3_17',
    code: 'CHAR_17',
    name: 'Tuấn',
    roleVi: 'Em trai chồng, bênh anh xem thường vợ anh',
    visualDnaVi: 'Người đàn ông 29 tuổi, hay nghe lời mẹ và anh trai',
    visualDnaEn: '29-year-old Vietnamese man, smug smirk',
    defaultOutfitEn: 'loose navy-blue t-shirt'
  });

  const loc04CommaMarble: ChannelLocation = {
    id: 'r3_loc04',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_04',
    nameVi: 'Phòng khách kiêm phòng ăn nhà cấp 4',
    settingDnaVi: 'Phòng khách kiêm phòng ăn, nổi bật bàn ăn mặt đá marble trắng vân xám, chân vàng đồng và tivi treo tường',
    settingDnaEn: '',
    lightingTimeEn: 'Soft natural indoor daylight',
    keyPropsEn: '',
    colorPaletteEn: 'warm beige, white marble',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };

  // Kiểm tra identity field + chữ "Nam" viết hoa
  assert.equal(
    normalizePronounsByCast(
      'CHAR_88 slammed her hand on the table.',
      ['CHAR_88'],
      [{ code: 'CHAR_88', name: 'Dũng', identity: '30-year-old Vietnamese man' }],
      'CHAR_88'
    ),
    'CHAR_88 slammed his hand on the table.'
  );
  assert.equal(
    normalizePronounsByCast(
      'siding with her older brother',
      ['CHAR_89'],
      [{ code: 'CHAR_89', name: 'Tuấn', gender: 'Nam' }],
      'CHAR_89'
    ),
    'siding with his older brother'
  );

  // Thứ tự mảng charactersPresent trên 1A cố tình đặt [CHAR_16, CHAR_17, CHAR_15]
  // nhưng lượt thoại cao nhất là CHAR_15 (3 lượt) & CHAR_16 (3 lượt) vs CHAR_17 (1 lượt)
  const frames: CleanSceneFrame[] = [
    makeFrame({
      id: 'r3_1A',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      locationId: 'LOC_04',
      cameraAngle: 'medium_wide',
      charactersPresent: ['CHAR_16', 'CHAR_17', 'CHAR_15'],
      basePromptEn:
        'Medium wide shot, CHAR_16 seated at the table with the lit television directly behind her in the background, CHAR_17 beside him, CHAR_15 standing opposite',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 sits tensely with the television directly behind her in the background.',
        cleanMotionPrompt: 'CHAR_16 sits tensely with the television directly behind her in the background.',
        charactersPresent: ['CHAR_16', 'CHAR_17', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Mâm này chỉ đàn ông ngồi!'
      }
    }),
    makeFrame({
      id: 'r3_2B',
      sceneNumber: 2,
      shotCode: '2B',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_17'],
      basePromptEn: 'CHAR_17 smirks, siding with her older brother',
      videoPrompt: {
        motionPromptEn: 'CHAR_17 speaks mockingly, siding with her older brother.',
        cleanMotionPrompt: 'CHAR_17 speaks mockingly, siding with her older brother.',
        charactersPresent: ['CHAR_17'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_17',
        deliveryToneEn: 'smug, siding with her older brother',
        spokenLineVi: 'Anh em nói đúng mà!'
      }
    }),
    makeFrame({
      id: 'r3_2G',
      sceneNumber: 2,
      shotCode: '2G',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_16'],
      basePromptEn: 'CHAR_16 slammed her hand on the table and jumped up',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 slammed her hand on the table and jumped up.',
        cleanMotionPrompt: 'CHAR_16 slammed her hand on the table and jumped up.',
        charactersPresent: ['CHAR_16'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Cô im đi!'
      }
    }),
    makeFrame({
      id: 'r3_3G',
      sceneNumber: 3,
      shotCode: '3G',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_16'],
      basePromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table',
      videoPrompt: {
        motionPromptEn: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        cleanMotionPrompt: 'CHAR_16 gritted her teeth, her hands clenched tightly on the table.',
        charactersPresent: ['CHAR_16'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Bước ra khỏi nhà này!'
      }
    }),
    makeFrame({
      id: 'r3_3H',
      sceneNumber: 3,
      shotCode: '3H',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'CHAR_15 stands firm looking straight ahead',
      videoPrompt: {
        motionPromptEn: 'CHAR_15 speaks calmly.',
        cleanMotionPrompt: 'CHAR_15 speaks calmly.',
        charactersPresent: ['CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_15',
        spokenLineVi: 'Tôi không nhịn nữa.'
      }
    }),
    makeFrame({
      id: 'r3_3I',
      sceneNumber: 3,
      shotCode: '3I',
      locationId: 'LOC_04',
      cameraAngle: 'closeup_reaction',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'CHAR_15 picks up her bag',
      videoPrompt: {
        motionPromptEn: 'CHAR_15 picks up her bag.',
        cleanMotionPrompt: 'CHAR_15 picks up her bag.',
        charactersPresent: ['CHAR_15'],
        excludedFields: [],
        cameraMovement: 'static',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_15',
        spokenLineVi: 'Tôi đi đây.'
      }
    })
  ];

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Round 3 root-cause fixes',
    frames,
    characters: [charPhong, charTuan, charMai],
    channelLocations: [loc04CommaMarble],
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync'
  });

  const shot1A = pack.shots.find((s) => s.shotCode === '1A')!;
  const shot2B = pack.shots.find((s) => s.shotCode === '2B')!;
  const shot2G = pack.shots.find((s) => s.shotCode === '2G')!;
  const shot3G = pack.shots.find((s) => s.shotCode === '3G')!;

  // 1. Neutral TV background + zero male `her` leaks in 2B / 2G / 3G (Keyframe, Motion, DIALOGUE)
  assert.match(shot1A.imagePromptEn, /directly behind the table in the background/i);
  assert.match(shot1A.motionPromptEn, /directly behind the table in the background/i);
  assert.doesNotMatch(shot2B.imagePromptEn, /\bher\b/i);
  assert.doesNotMatch(shot2B.motionPromptEn, /\bher\b/i);
  assert.doesNotMatch(shot2G.imagePromptEn, /\bslammed her hand\b/i);
  assert.doesNotMatch(shot2G.motionPromptEn, /\bslammed her hand\b/i);
  assert.doesNotMatch(shot3G.imagePromptEn, /\bgritted her teeth\b|\bher hands\b/i);
  assert.doesNotMatch(shot3G.motionPromptEn, /\bgritted her teeth\b|\bher hands\b/i);

  // 2. 1A selects opposing pair by dialogue turns (CHAR_16 + CHAR_15 + LOC_04), never CHAR_17
  assert.deepEqual(
    shot1A.flowRecipe.ingredients.map((i) => i.code),
    ['CHAR_16', 'CHAR_15', 'LOC_04']
  );

  // 3. Part 2 LOC_04 preserves exact marble table material despite comma & 'mặt đá marble trắng'
  assert.match(
    pack.sectionTexts.part2Locations,
    /white marble dining table with gray veins and gold-bronze legs/i
  );
  assert.doesNotMatch(pack.sectionTexts.part2Locations, /\bfamily dining table\b/i);
});

test('88. Round-4 regressions: LOC_05 no dining table, LOC_04 idempotent marble table, mixed-gender keeps towards her, and 1A/3G recover real motion action', () => {
  const makeChar = (overrides: Partial<ChannelCharacter> & Pick<ChannelCharacter, 'id' | 'code' | 'name'>): ChannelCharacter => ({
    ownerId: 'u1',
    channelId: 'ch1',
    roleVi: '',
    visualDnaVi: '',
    visualDnaEn: '',
    defaultOutfitEn: '',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    voiceAccentVi: 'Miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent',
    voiceStyleVi: '',
    isLocked: true,
    createdAt: '',
    updatedAt: '',
    ...overrides
  });
  const makeFrame = (overrides: Partial<CleanSceneFrame>): CleanSceneFrame => ({
    id: overrides.shotCode || 'r4_f',
    kind: 'scene',
    sceneNumber: 1,
    shotCode: '1A',
    label: overrides.shotCode || '1A',
    aspectRatio: '16:9',
    basePromptEn: '',
    cleanPrompt: '',
    charactersPresent: [],
    locationId: 'LOC_04',
    cameraAngle: 'establishing_wide',
    isSceneAnchor: false,
    excludedFields: [],
    videoPrompt: null,
    ...overrides
  });

  const charMai = makeChar({
    id: 'r4_15',
    code: 'CHAR_15',
    name: 'Mai',
    roleVi: 'Vợ',
    visualDnaVi: 'Người phụ nữ 28 tuổi hiền lành',
    visualDnaEn: '28-year-old Vietnamese woman',
    defaultOutfitEn: 'worn dusty-pink puff-sleeve blouse, gray fabric trousers'
  });
  const charPhong = makeChar({
    id: 'r4_16',
    code: 'CHAR_16',
    name: 'Phong',
    roleVi: 'Chồng gia trưởng',
    visualDnaVi: 'Người đàn ông 32 tuổi',
    visualDnaEn: '32-year-old Vietnamese man',
    defaultOutfitEn: 'white button-up shirt'
  });

  // 1a. LOC_05 outside porch must NEVER contain dining table / marble even if style guide mentions dining table
  const loc05Porch: ChannelLocation = {
    id: 'r4_loc05',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_05',
    nameVi: 'Hiên trước cửa chính',
    settingDnaVi: 'hiên ngoài cửa chính đã khép, Trưa cuối tuần',
    settingDnaEn: '',
    lightingTimeEn: '',
    keyPropsEn: '',
    colorPaletteEn: 'neutral daylight',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };
  // 1b. LOC_04 empty settingDnaEn -> must emit marble phrase ONCE, never "white marble white marble"
  const loc04EmptyEn: ChannelLocation = {
    id: 'r4_loc04_empty',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'LOC_04',
    nameVi: 'Phòng khách kiêm phòng ăn nhà cấp 4',
    settingDnaVi: 'Phòng khách kiêm phòng ăn, nổi bật bàn ăn mặt đá marble trắng vân xám, chân vàng đồng',
    settingDnaEn: '',
    lightingTimeEn: '',
    keyPropsEn: '',
    colorPaletteEn: 'warm beige',
    negativeTraitsEn: '',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };
  // 1c. Legacy already-duplicated LOC_04 string -> must deduplicate cleanly
  const loc04AlreadyDup: ChannelLocation = {
    ...loc04EmptyEn,
    id: 'r4_loc04_dup',
    settingDnaEn:
      'Vietnamese dining room, featuring white marble white marble dining table with gray veins and gold-bronze legs with gray veins and gold-bronze legs'
  };

  const specDup = resolveConcreteLocationSpec({
    id: 'LOC_04',
    nameVi: loc04AlreadyDup.nameVi,
    settingDnaVi: loc04AlreadyDup.settingDnaVi,
    settingDnaEn: loc04AlreadyDup.settingDnaEn,
    lightingTimeEn: ''
  });
  assert.doesNotMatch(specDup.settingDnaEn, /white marble\s+white marble/i);
  assert.equal(
    (specDup.settingDnaEn.match(/with gray veins and gold-bronze legs/gi) || []).length,
    1
  );

  // 2. Direct mixed-gender normalizePronounsByCast check: preserve "towards her", fix "her hand" -> "his hand"
  assert.equal(
    normalizePronounsByCast(
      'CHAR_16 pushes the bowl back towards her',
      ['CHAR_16', 'CHAR_15'],
      [charPhong, charMai],
      'CHAR_16'
    ),
    'CHAR_16 pushes the bowl back towards her'
  );
  assert.equal(
    normalizePronounsByCast(
      'CHAR_16 pushes the bowl back towards his',
      ['CHAR_16', 'CHAR_15'],
      [charPhong, charMai],
      'CHAR_16'
    ),
    'CHAR_16 pushes the bowl back towards her'
  );
  assert.equal(
    normalizePronounsByCast(
      'CHAR_16 reaches out and forcefully pushes the bowl back towards her.',
      ['CHAR_16', 'CHAR_15'],
      [charPhong, charMai],
      'CHAR_16'
    ),
    'CHAR_16 reaches out and forcefully pushes the bowl back towards her.'
  );
  assert.equal(
    normalizePronounsByCast(
      'CHAR_16 slammed her hand on the table and glaring at her sharply.',
      ['CHAR_16', 'CHAR_15'],
      [charPhong, charMai],
      'CHAR_16'
    ),
    'CHAR_16 slammed his hand on the table and glaring at her sharply.'
  );

  const frames: CleanSceneFrame[] = [
    makeFrame({
      id: 'r4_1A',
      sceneNumber: 1,
      shotCode: '1A',
      isSceneAnchor: true,
      locationId: 'LOC_04',
      cameraAngle: 'medium_wide',
      charactersPresent: ['CHAR_16', 'CHAR_15'],
      basePromptEn: 'Medium wide shot, CHAR_16 and CHAR_15, sitting tensely on the wooden chair',
      videoPrompt: {
        motionPromptEn:
          'Slow gentle push-in on CHAR_16 speaking naturally (stern, Northern Vietnamese accent), CHAR_16 reaches out and forcefully pushes the bowl back towards her, realistic lip movement and blinking, stable lighting',
        cleanMotionPrompt:
          'CHAR_16 reaches out and forcefully pushes the bowl back towards her.',
        charactersPresent: ['CHAR_16', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'Slow gentle push-in',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Cô ngồi bàn khác đi!'
      }
    }),
    makeFrame({
      id: 'r4_3G',
      sceneNumber: 3,
      shotCode: '3G',
      locationId: 'LOC_04',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_16', 'CHAR_15'],
      basePromptEn: 'Medium shot, CHAR_16, holding a small personal prop in tight focus',
      videoPrompt: {
        motionPromptEn:
          'Subtle tense handheld push-in on CHAR_16 speaking naturally (furious, Northern Vietnamese accent), CHAR_16 gritted his teeth with clenched fists on the table, realistic lip movement and blinking, stable lighting',
        cleanMotionPrompt: 'CHAR_16 gritted his teeth with clenched fists on the table.',
        charactersPresent: ['CHAR_16', 'CHAR_15'],
        excludedFields: [],
        cameraMovement: 'Subtle tense handheld push-in',
        durationSec: 5,
        speechMode: 'on_camera_lipsync',
        speakerCode: 'CHAR_16',
        spokenLineVi: 'Đừng thách thức tôi!'
      }
    }),
    makeFrame({
      id: 'r4_5A',
      sceneNumber: 5,
      shotCode: '5A',
      isSceneAnchor: true,
      locationId: 'LOC_05',
      cameraAngle: 'medium_two_shot',
      charactersPresent: ['CHAR_15'],
      basePromptEn: 'Medium shot, CHAR_15 steps onto the quiet front porch'
    })
  ];

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Round 4 regression fixes',
    frames,
    characters: [charPhong, charMai],
    channelLocations: [loc04EmptyEn, loc05Porch],
    aspectRatio: '16:9',
    format: 'google_flow',
    motionAudioMode: 'veo3_native_lipsync',
    visualStyleGuide: 'Vietnamese drama with white marble dining table'
  });

  const shot1A = pack.shots.find((s) => s.shotCode === '1A')!;
  const shot3G = pack.shots.find((s) => s.shotCode === '3G')!;
  const shot5A = pack.shots.find((s) => s.shotCode === '5A')!;

  // 1. LOC_05 has NO dining table / marble; LOC_04 has marble phrase EXACTLY ONCE
  const loc05Plate = pack.locations.find((l) => l.code === 'LOC_05')!;
  const loc04Plate = pack.locations.find((l) => l.code === 'LOC_04')!;
  assert.doesNotMatch(loc05Plate.emptyPlatePromptEn, /dining table|marble/i);
  assert.doesNotMatch(shot5A.imagePromptEn, /dining table|marble/i);
  assert.doesNotMatch(loc04Plate.emptyPlatePromptEn, /white marble\s+white marble/i);
  const loc04ArchSection =
    loc04Plate.emptyPlatePromptEn
      .split('LOCKED ARCHITECTURE & FURNITURE:\n')[1]
      ?.split('\n\n')[0] || '';
  assert.equal(
    (loc04ArchSection.match(/white marble dining table with gray veins and gold-bronze legs/gi) || []).length,
    1
  );

  // 2. 1A Motion & Keyframe preserve "towards her"
  assert.match(shot1A.motionPromptEn, /pushes the bowl back towards her\b/i);
  assert.doesNotMatch(shot1A.motionPromptEn, /towards his\b/i);
  assert.match(shot1A.imagePromptEn, /pushes the bowl back towards her\b/i);

  // 3. 1A & 3G SCENE & ACTION recovered real actions (no wooden chair / no small personal prop)
  const sceneAction1A = shot1A.imagePromptEn.split('\n\nCHARACTERS IN FRAME')[0];
  const sceneAction3G = shot3G.imagePromptEn.split('\n\nCHARACTERS IN FRAME')[0];
  assert.doesNotMatch(sceneAction1A, /sitting tensely on the wooden chair/i);
  assert.doesNotMatch(sceneAction3G, /small personal prop/i);
  assert.match(sceneAction3G, /gritted his teeth with clenched fists/i);
});

