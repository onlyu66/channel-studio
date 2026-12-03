import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  SCHEMA_VERSION
} from '../types/domain';
import { CleanSceneFrame, mapCleanFrameToChannelSlotKey } from './cleanFrameStoryboard';
import { buildShotContinuityPlan, MAX_IMAGE_CONDITIONING_REFS } from './characterContinuity';
import {
  applyVisionFixPatchToPromptEn,
  buildEmptyLocationPlatePromptEn,
  buildMasterStyleLockBlockEn,
  buildMultiPlatformExternalRenderPack,
  extractAutoSyncLocationsFromOutputs,
  mergeChannelLocationsWithSceneBible,
  normalizeLocationCode,
  normalizeVisionAuditResponse,
  resolvePreviousShotAnchor,
  validateContinuityAuditPayload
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
  assert.equal(flowPack.shots[1].flowRecipe.flowMode, 'frames_to_video');
  assert.match(flowPack.shots[1].flowRecipe.instructionVi, /Frames-to-Video/);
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
  assert.match(shot1Veo.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_01 \(Minh Anh\)/);
  assert.match(shot1Veo.motionPromptEn, /speaks directly in Vietnamese/);
  assert.match(shot1Veo.motionPromptEn, /"Em mang báo cáo tài chính quý này cho anh rồi nè\."/);
  assert.match(shot1Veo.motionPromptEn, /LISTENER LOCK: CHAR_02 listens attentively with mouth naturally closed/);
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
  assert.match(shot1Dub.motionPromptEn, /EXTERNAL LIP-SYNC READY: CHAR_01 \(Minh Anh\)/);
  assert.match(shot1Dub.motionPromptEn, /mouth area well-lit and completely unobstructed/);
  assert.match(shot1Dub.motionPromptEn, /LISTENER LOCK: CHAR_02 listens quietly with mouth naturally closed/);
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
  assert.match(overriddenShot.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn\)/);
  assert.match(overriddenShot.motionPromptEn, /"Cảm ơn em, để anh xem ngay bây giờ nhé\."/);
  assert.match(overriddenShot.motionPromptEn, /LISTENER LOCK: CHAR_01 listens attentively/);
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
  assert.match(shot1A.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_01 \(Minh Anh\)/);
  assert.match(shot1A.motionPromptEn, /LISTENER LOCK: CHAR_02/);

  // Shot 1B -> CHAR_02 Tuấn resolved from Step 4 dialogue_lines AND bidirectionally synced into 1B's scene & image prompt!
  const shot1B = pack.shots[1];
  assert.equal(shot1B.speechSpec?.speakerCode, 'CHAR_02');
  assert.equal(shot1B.speechSpec?.speakerName, 'Tuấn');
  assert.equal(shot1B.speechSpec?.speakerSource, 'script_dialogue');
  assert.equal(shot1B.speechSpec?.speakerAutoSyncedToScene, true);
  assert.deepEqual(shot1B.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.match(shot1B.imagePromptEn, /- CHAR_02: 30-year-old Vietnamese man/);
  assert.match(shot1B.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn\)/);
  assert.match(shot1B.motionPromptEn, /LISTENER LOCK: CHAR_01/);
  assert.match(shot1B.motionPromptEn, /Keep CHAR_01, CHAR_02 face, hair, and outfit/);

  // Shot 2A -> Swapped code in Step 4 ("CHAR_01" + "Tuấn") resolves cleanly by character identity to CHAR_02 (Tuấn)!
  const shot2A = pack.shots[2];
  assert.deepEqual(shot2A.matchedCharacterCodes, ['CHAR_01', 'CHAR_02']);
  assert.equal(shot2A.speechSpec?.speakerCode, 'CHAR_02');
  assert.equal(shot2A.speechSpec?.speakerName, 'Tuấn');
  assert.match(shot2A.motionPromptEn, /DIALOGUE & LIP-SYNC \(NATIVE AUDIO\): CHAR_02 \(Tuấn\)/);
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



