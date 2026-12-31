import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateVideoOutputStaleness,
  parseStoryboardJson,
  sanitizeBasePrompt,
  syncImageAndVideoStoryboards
} from './cleanFrameStoryboard';
import {
  buildCharacterBodyTurnaroundPromptEn,
  buildCharacterPortraitPromptEn,
  buildExternalRenderPromptForFrame,
  normalizeMeaningfulPropsEn,
  resolveFramingHintForCharacterCount,
  sanitizeConflictingTvGlowLighting,
  sanitizePhoneScreenUiParadox,
  sanitizeSceneActionLightingForMuseAi,
  stripApronFromOutfitEn,
  stripFlickerProneMicroAccessories,
  stripInteractiveHandheldPropsFromFixedSet,
  syncSceneActionFramingForCharacterCount
} from './characterContinuity';
import {
  buildEmptyLocationPlatePromptEn,
  buildMultiPlatformExternalRenderPack,
  buildSyncedMotionPromptEn,
  extractCharacterSidesFromText,
  getMuseWorkflowTemplate,
  hasDynamicCameraMovement,
  isIndoorQuietEnvironment,
  MUSE_INCLUDE_PHASE5_STORAGE_KEY,
  needsStaticIndoorWetnessGuard,
  resolveEffectiveMuseVoiceAccentEn,
  stripDuplicateAccentFromToneEn,
  stripHumanPortraitClausesForEmptyPlate,
  UNIVERSAL_MUSE_WORKFLOW_V2,
  UNIVERSAL_MUSE_WORKFLOW_V2_1,
  UNIVERSAL_MUSE_WORKFLOW_V2_2,
  validateImageVideoPackAlignment
} from './sceneConsistencyEngine';
import { resolveEffectiveVideoDurationPolicy } from '../config/durationPresets';
import { stripRedundantNoTextClauses } from './imagePromptQuality';
import { buildChannelVoiceCast } from './phonicDialogueStudio';
import { buildAgentContextXml } from './contextBuilder';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import { CONTENT_GENRE_PRESETS } from '../config/contentGenres.config';
import { AgentOutput, Channel, ChannelCharacter, PlatformProfile } from '../types/domain';

function makeChar(overrides: Partial<ChannelCharacter> = {}): ChannelCharacter {
  const now = '2026-06-01T00:00:00.000Z';
  return {
    id: overrides.id || 'char_1',
    ownerId: 'u1',
    channelId: 'ch1',
    code: overrides.code || 'CHAR_01',
    name: overrides.name || 'Mẹ chồng',
    roleVi: overrides.roleVi || 'Nhân vật chính',
    visualDnaVi: overrides.visualDnaVi || 'Phụ nữ Việt 58 tuổi, tóc muối tiêu búi gọn, nếp nhăn đuôi mắt rõ',
    visualDnaEn:
      overrides.visualDnaEn ||
      '58yo Vietnamese woman, distinct salt-and-pepper hair tied in neat low bun, defined crow feet and nasolabial folds.',
    defaultOutfitEn: overrides.defaultOutfitEn || 'dark teal linen blouse.',
    signaturePropsEn: overrides.signaturePropsEn,
    negativeTraitsEn: overrides.negativeTraitsEn,
    voiceAccentVi: overrides.voiceAccentVi,
    voiceAccentEn: overrides.voiceAccentEn,
    voiceStyleVi: overrides.voiceStyleVi,
    isLocked: true,
    createdAt: now,
    updatedAt: now
  };
}

function makeAgentOut(overrides: Partial<AgentOutput>): AgentOutput {
  return {
    id: overrides.id || 'out_1',
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: overrides.itemId ?? 'item_1',
    agentId: overrides.agentId || 'image_gen',
    version: overrides.version ?? 1,
    status: overrides.status || 'approved',
    inherited: overrides.inherited ?? false,
    notes: overrides.notes ?? '',
    basedOn: overrides.basedOn || {},
    result: overrides.result || {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: overrides.createdAt || '2026-06-01T10:00:00.000Z',
    approvedAt: overrides.approvedAt ?? '2026-06-01T10:00:00.000Z'
  };
}

// GROUP 1: 6a <-> 6b strict 1-1 mapping, stale invalidation, and pre-export validation
test('Group 1: evaluateVideoOutputStaleness blocks stale 6b from older script or 6a version', () => {
  const scriptV2 = makeAgentOut({ agentId: 'script', version: 2, createdAt: '2026-06-01T10:10:00.000Z' });
  const imageV2 = makeAgentOut({
    agentId: 'image_gen',
    version: 2,
    basedOn: { script: 2 },
    createdAt: '2026-06-01T10:12:00.000Z'
  });
  const videoOldFromV1 = makeAgentOut({
    agentId: 'video_gen',
    version: 1,
    status: 'approved',
    basedOn: { script: 1, image_gen: 1 },
    createdAt: '2026-06-01T10:00:00.000Z'
  });

  const check = evaluateVideoOutputStaleness({
    scriptOutput: scriptV2,
    imageOutput: imageV2,
    videoOutput: videoOldFromV1
  });
  assert.equal(check.isStale, true);
  assert.equal(check.code, 'older_image_version');
  assert.ok(check.reasonVi && check.reasonVi.includes('v1'));

  const videoFresh = makeAgentOut({
    agentId: 'video_gen',
    version: 2,
    status: 'approved',
    basedOn: { script: 2, image_gen: 2 },
    createdAt: '2026-06-01T10:15:00.000Z'
  });
  const freshCheck = evaluateVideoOutputStaleness({
    scriptOutput: scriptV2,
    imageOutput: imageV2,
    videoOutput: videoFresh
  });
  assert.equal(freshCheck.isStale, false);
  assert.equal(freshCheck.code, 'ok');
});

test('Group 1: syncImageAndVideoStoryboards maps strictly 1-1 by shot_code and never cross-zips explicit shot codes', () => {
  const imgJson = JSON.stringify({
    core: { visual_style_guide: 'Warm 3000K indoor lighting' },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        { scene: 1, shot_code: '1A', base_prompt_en: 'Scene 1A beef price', characters_present: ['CHAR_01', 'CHAR_02'], spatial_blocking: 'CHAR_01 on frame left, CHAR_02 on frame right' },
        { scene: 6, shot_code: '6A', base_prompt_en: 'Scene 6A reaction', characters_present: ['CHAR_02'], spatial_blocking: 'CHAR_02 on frame right' },
        { scene: 6, shot_code: '6B', base_prompt_en: 'Scene 6B husband', characters_present: ['CHAR_03'], spatial_blocking: 'CHAR_03 center' },
        { scene: 7, shot_code: '7A', base_prompt_en: 'Scene 7A all three', characters_present: ['CHAR_01', 'CHAR_02', 'CHAR_03'] }
      ]
    }
  });
  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        { scene: 1, shot_code: '1A', characters_present: ['CHAR_01', 'CHAR_03'], motion_prompt_en: 'CHAR_01 on frame right leans forward slowly.' },
        { scene: 6, shot_code: '6C', characters_present: ['CHAR_02'], motion_prompt_en: 'Old orphaned shot 6C clip' }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  assert.equal(synced.videoStatus.matchedCount, 1);
  // 6C must NOT bleed into 6A or 6B!
  const frame6A = synced.frames.find((f) => f.shotCode === '6A');
  const frame6B = synced.frames.find((f) => f.shotCode === '6B');
  const frame7A = synced.frames.find((f) => f.shotCode === '7A');
  assert.equal(frame6A?.videoPrompt, null);
  assert.equal(frame6B?.videoPrompt, null);
  assert.equal(frame7A?.videoPrompt, null);
  assert.deepEqual(synced.videoStatus.unmatchedImageShotCodes, ['6A', '6B', '7A']);
  assert.deepEqual(synced.videoStatus.unmatchedVideoShotCodes, ['6C']);

  // Pre-export alignment validation catches missing motion, character mismatch, and left/right blocking flip!
  const validation = validateImageVideoPackAlignment({ frames: synced.frames });
  assert.equal(validation.isAligned, false);
  assert.ok(validation.issues.some((i) => i.shotCode === '1A' && i.kind === 'character_mismatch'));
  assert.ok(validation.issues.some((i) => i.shotCode === '1A' && i.kind === 'blocking_drift'));
  assert.ok(validation.issues.some((i) => i.shotCode === '6A' && i.kind === 'missing_motion'));
});

// GROUP 2: String builder bugs (glued no subtitles, double periods, dynamic framing)
test('Group 2: fixes glued no subtitles bug, double periods, and hardcoded two-shot framing for 1 and 3 characters', () => {
  const dirty1 = 'Tense family expressions, zero text, no words, no letters, no captions, no titles, no UI text overlays, no watermarks, no typography, no subtitles.';
  const cleaned1 = sanitizeBasePrompt(dirty1);
  assert.doesNotMatch(cleaned1, /expressionsno/i);
  assert.doesNotMatch(cleaned1, /no subtitles/i);
  assert.equal(cleaned1, 'Tense family expressions');

  const dirty2 = 'Holding phone screen zero text, no words, no letters, no captions, no titles, no UI text overlays, no watermarks, no typography, no subtitles';
  const cleaned2 = stripRedundantNoTextClauses(dirty2);
  assert.doesNotMatch(cleaned2, /screenno/i);
  assert.doesNotMatch(cleaned2, /no subtitles/i);

  // Dynamic framing for 1, 2, 3 characters
  assert.match(resolveFramingHintForCharacterCount('medium_two_shot', 1), /single character/i);
  assert.doesNotMatch(resolveFramingHintForCharacterCount('medium_two_shot', 1), /two-shot framing both/i);
  assert.match(resolveFramingHintForCharacterCount('medium_two_shot', 2), /two-shot framing both characters/i);
  assert.match(resolveFramingHintForCharacterCount('medium_two_shot', 3), /group shot framing all 3 characters/i);
  assert.doesNotMatch(resolveFramingHintForCharacterCount('medium_two_shot', 3), /two-shot framing both/i);

  // Zero double periods ".." when inputs already end with "."
  const parsed = parseStoryboardJson(
    JSON.stringify({
      core: {
        scene_bible: [
          {
            id: 'LOC_01',
            name_vi: 'Bếp',
            setting_dna_en: 'Warm Vietnamese kitchen.',
            lighting_time_en: 'Warm tungsten 3000K indoor lighting, TV switched OFF with black screen.',
            key_props_en: 'wooden dining table, smartphone, blue ledger.',
            color_palette_en: 'warm amber and wood.'
          }
        ]
      },
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 7,
            shot_code: '7A',
            camera_angle: 'medium_two_shot',
            location_id: 'LOC_01',
            characters_present: ['CHAR_01', 'CHAR_02', 'CHAR_03'],
            spatial_blocking: 'CHAR_01 left, CHAR_03 center, CHAR_02 right.',
            base_prompt_en: 'All three family members talk calmly at the wooden table, zero text, no words, no letters, no captions, no titles, no UI text overlays, no watermarks, no typography, no subtitles.'
          }
        ]
      }
    })
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ chồng' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'Con dâu' }),
    makeChar({ id: 'c3', code: 'CHAR_03', name: 'Chồng' })
  ];
  const res = buildExternalRenderPromptForFrame({
    frame: parsed.frames[0],
    characters: chars,
    sceneBible: parsed.sceneBible,
    aspectRatio: '9:16',
    format: 'standard'
  });

  assert.ok(!res.promptEn.includes('..'), `Found double period in:\n${res.promptEn}`);
  assert.doesNotMatch(res.promptEn, /two-shot framing both characters/i);
  assert.match(res.promptEn, /group shot framing all 3 characters/i);
  // Prop deduplication removes smartphone from LOC_01 fixed props
  assert.doesNotMatch(res.promptEn, /key props:[^\n]*smartphone/i);
});

// GROUP 3: Muse AI preset + Silent Render Mode + Close-up compact environment
test('Group 3: Muse AI export preset removes Midjourney flags, adds Reference Mapping, compacts close-ups, and defaults to Silent Render', () => {
  const imgJson = JSON.stringify({
    core: {
      visual_style_guide: 'Warm 3000K indoor lighting, TV switched OFF with black screen.',
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Phòng ăn',
          setting_dna_en: 'Vietnamese dining room with teak table, dark wood cabinet, ceramic dishes, sofa in back.',
          lighting_time_en: 'Warm tungsten 3000K indoor lighting, TV switched OFF with black screen',
          key_props_en: 'market ledger, smartphone, teacups',
          color_palette_en: 'warm amber, wood brown, soft cream'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 on frame left, CHAR_02 on frame right',
          base_prompt_en: 'CHAR_01 taps the blue ledger while CHAR_02 listens calmly.'
        },
        {
          scene: 1,
          shot_code: '1B',
          camera_angle: 'closeup_reaction',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          spatial_blocking: 'CHAR_02 on frame right looking left',
          outfit_override_en: 'CHAR_02: cream cotton blouse without apron',
          static_overlay_in_post: true,
          base_prompt_en: 'Close-up of CHAR_02 holding smartphone showing clean banking statement interface.'
        }
      ]
    }
  });
  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          characters_present: ['CHAR_01', 'CHAR_02'],
          duration_sec: 5,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          spoken_line_vi: 'Một cân thịt bò ba trăm nghìn mà con ghi sổ kiểu gì thế?',
          delivery_tone_en: 'stern questioning tone',
          motion_prompt_en: 'CHAR_01 taps the market ledger once with tense eyes while CHAR_02 stays still.'
        },
        {
          scene: 1,
          shot_code: '1B',
          characters_present: ['CHAR_02'],
          duration_sec: 5,
          speech_mode: 'silent',
          motion_prompt_en: 'CHAR_02 lowers gaze softly with quiet composure.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  const chars = [
    makeChar({
      id: 'c1',
      code: 'CHAR_01',
      name: 'Mẹ chồng',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent'
    }),
    makeChar({
      id: 'c2',
      code: 'CHAR_02',
      name: 'Con dâu',
      defaultOutfitEn: 'cream cotton blouse with beige kitchen apron',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent'
    })
  ];

  const musePack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Một cân thịt bò ba trăm nghìn',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    aspectRatio: '9:16',
    visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '',
    format: 'muse_ai'
  });

  // Default audio mode for Muse AI is silent_render
  assert.equal(musePack.motionAudioMode, 'silent_render');
  // Zero Midjourney flags anywhere in Muse AI pack
  assert.doesNotMatch(musePack.fullText, /--ar\b|--style raw|--no\b|--cref|--sref/);
  // Zero long negative boilerplate in Muse AI pack
  assert.doesNotMatch(musePack.fullText, /zero text, no words, no letters/i);

  // Shot 1A has Multi-Reference mapping
  const shot1A = musePack.shots.find((s) => s.shotCode === '1A');
  assert.ok(shot1A);
  assert.match(
    shot1A.imagePromptEn,
    /Reference Mapping: Ref 1 = CHAR_01 portrait\/body, Ref 2 = CHAR_02 portrait\/body, Ref 3 = LOC_01 empty plate/
  );
  // Silent Render motion prompt is concise (under 70 words) and includes indoor quiet room tone lock
  const wordCount = shot1A.motionPromptEn.trim().split(/\s+/).length;
  assert.ok(wordCount >= 18 && wordCount <= 70, `Expected 18-70 words for Muse Motion, got ${wordCount}: ${shot1A.motionPromptEn}`);
  assert.match(shot1A.motionPromptEn, /quiet indoor room tone only, no dialogue, no birdsong, no rain sound/i);

  // Shot 1B (Close-Up): does NOT dump full LOCKED ENVIRONMENT furniture list; applies outfit_override_en; avoids screen-text paradox
  const shot1B = musePack.shots.find((s) => s.shotCode === '1B');
  assert.ok(shot1B);
  assert.match(shot1B.imagePromptEn, /LIGHTING & BOKEH BACKGROUND \(LOC_01\)/);
  assert.doesNotMatch(shot1B.imagePromptEn, /dark wood cabinet, ceramic dishes, sofa/i);
  assert.match(shot1B.imagePromptEn, /cream cotton blouse without apron/);
  assert.doesNotMatch(shot1B.imagePromptEn, /clean banking statement interface/i);
  assert.match(shot1B.imagePromptEn, /composited in CapCut/i);
});

// GROUP 4 & 5: Studio lighting isolation in Part 1, Voice Accent Lock, Single-Speaker Lock
test('Group 4 & 5: Part 1 character sheets isolate neutral studio lighting; Native Audio & Phonic lock regional voice accent', () => {
  const ch = makeChar({
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    voiceAccentVi: 'Giọng miền Bắc',
    voiceAccentEn: 'Northern Vietnamese accent'
  });
  const diningStyle = 'Warm golden dining pendant lamp contrasting with cooler ambient television glow from living room';
  const portrait = buildCharacterPortraitPromptEn(ch, {
    format: 'standard',
    visualStyleGuide: diningStyle
  });
  const body = buildCharacterBodyTurnaroundPromptEn(ch, diningStyle);

  assert.doesNotMatch(portrait, /Channel Visual Style|television glow|dining pendant/i);
  assert.doesNotMatch(body, /Channel Visual Style|television glow|dining pendant/i);
  assert.match(portrait, /5500K studio softbox/i);
  assert.match(body, /5500K studio softbox/i);

  // Prop deduplication helper
  assert.equal(
    stripInteractiveHandheldPropsFromFixedSet('wooden dining table, smartphone, blue ledger, mobile phone'),
    'wooden dining table, blue ledger'
  );

  // Phonic cast preserves voiceAccentVi
  const cast = buildChannelVoiceCast([ch]);
  assert.equal(cast[0].voiceAccentVi, 'Giọng miền Bắc');
  assert.match(cast[0].voiceStyleVi, /Giọng miền Bắc/);

  // Native Audio motion prompt injects Northern Vietnamese accent and enforces single-speaker line
  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            base_prompt_en: 'CHAR_01 speaks calmly'
          }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            duration_sec: 5,
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_01',
            spoken_line_vi: 'Mẹ hỏi thật nhé.\nCHAR_02: Dạ con mua ở chợ ạ.',
            delivery_tone_en: 'firm calm tone',
            motion_prompt_en: 'CHAR_01 looks up calmly.'
          }
        ]
      }
    })
  );
  const nativeMotion = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [ch],
    allCharacters: [ch],
    matchedLocation: null,
    audioMode: 'veo3_native_lipsync',
    exportFormat: 'google_flow'
  });
  assert.match(nativeMotion, /Northern Vietnamese accent/);
  assert.match(nativeMotion, /single speaker only/i);
  assert.doesNotMatch(nativeMotion, /CHAR_02:/);
});

// GROUP 6: AI Video workflow context & agent prompt hardening
test('Group 6: production agent context marks ai_video workflow and agent configs enforce AI Video + drama continuity rules', () => {
  const channel: Channel = {
    id: 'ch1',
    ownerId: 'u1',
    name: 'Kênh Drama Gia Đình',
    platformId: 'tiktok',
    channelType: 'short_video',
    status: 'active',
    profile: {
      niche: 'Drama gia đình',
      audience: 'Khán giả Việt Nam',
      tone: 'Tự nhiên',
      contentLanguage: 'vi',
      contentGenre: 'short_film_drama',
      goals90d: 'Tăng tương tác',
      monetization: 'Affiliate',
      resources: {
        hoursPerWeek: 10,
        adBudget: '0',
        tools: 'Muse AI + CapCut',
        showFace: true
      },
      competitors: [],
      scaleConditions: {
        minWeeks: 4,
        minWinningFormats: 2,
        maxHoursPerContent: 3,
        signals: []
      }
    },
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z'
  };
  const platformProfile: PlatformProfile = {
    id: 'tiktok',
    ownerId: 'u1',
    name: 'TikTok',
    icon: 'video',
    channelTypes: ['short_video'],
    formats: [{ id: 'short_60s', name: 'Short 60s', spec: '9:16' }],
    distribution: 'For You',
    hookGuidelines: '3s hook',
    keyMetrics: [{ id: 'watch_time', label: 'Watch time', hint: 'Giữ chân người xem' }],
    restrictions: 'Không vi phạm tiêu chuẩn cộng đồng',
    ctaMechanisms: 'Bình luận tranh luận',
    monetization: 'Affiliate',
    lastCheckedAt: null,
    sources: [],
    needsVerification: false,
    updatedAt: '2026-06-01T00:00:00.000Z'
  };

  const ctx = buildAgentContextXml({
    agentId: 'production',
    channel,
    platformProfile,
    approvedOutputs: [],
    calendarItem: {
      id: 'item_1',
      ownerId: 'u1',
      channelId: 'ch1',
      day: 1,
      topic: 'Một cân thịt bò ba trăm nghìn',
      pillar: 'Gia đình',
      formatId: 'short_60s',
      goal: 'Viral',
      contentGenre: 'short_film_drama',
      origin: 'manual',
      status: 'in_progress',
      publishedAt: null,
      publishedUrl: null,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z'
    },
    channelCharacters: [
      makeChar({ voiceAccentVi: 'Giọng miền Bắc', voiceAccentEn: 'Northern Vietnamese accent' })
    ]
  });

  assert.match(ctx.contextXml, /"production_workflow":\s*"ai_video"/);
  assert.match(ctx.contextXml, /"voice_accent_en":\s*"Northern Vietnamese accent"/);
  assert.match(DEFAULT_AGENTS_CONFIG.production.systemInstruction, /CHẾ ĐỘ AI VIDEO/);
  assert.match(DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction, /outfit_override_en/);
  assert.match(DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction, /static_overlay_in_post/);
  assert.match(CONTENT_GENRE_PRESETS.short_film_drama.visualAudioRulesVi, /warm tungsten 3000K/i);
});

// REGRESSION FIXES 1-3: Phone screen UI grammar, legacy Muse AI sanitizers (apron state, micro-accessories, TV glow), and 3-char framing sync
test('Fix 1: sanitizePhoneScreenUiParadox replaces glowing smartphone banking UI + finger pointing cleanly with grammatical English', () => {
  const exactInput =
    'a glowing smartphone displaying a clean banking statement interface, her index finger pointing firmly at red expense figures';
  const cleaned = sanitizePhoneScreenUiParadox(exactInput);

  assert.equal(
    cleaned,
    'a smartphone angled away from the camera with its screen hidden from view for post-production overlay'
  );
  assert.doesNotMatch(cleaned, /displaying a holding/i);
  assert.doesNotMatch(cleaned, /red expense figures/i);
  assert.doesNotMatch(cleaned, /banking statement interface/i);

  const inSentence = sanitizePhoneScreenUiParadox(
    'CHAR_02 holds a glowing smartphone displaying a clean banking statement interface, her index finger pointing firmly at red expense figures across the dining table.'
  );
  assert.equal(
    inSentence,
    'CHAR_02 holds a smartphone angled away from the camera with its screen hidden from view for post-production overlay across the dining table.'
  );
  assert.doesNotMatch(inSentence, /displaying a holding/i);
  assert.doesNotMatch(inSentence, /red expense figures/i);
});

test('Fix 2 & 3: Clause-level Muse AI sanitizers leave zero orphan fragments, respect apron timeline boundary, and clean 2A + Visual Style cool lighting', () => {
  // 1) Clause-level micro-accessory stripping: zero orphan adjectives like "slim" or "minimalist silver analog"
  assert.equal(stripFlickerProneMicroAccessories('slim wristwatch'), '');
  assert.equal(stripFlickerProneMicroAccessories('minimalist silver analog wristwatch'), '');
  assert.equal(
    stripFlickerProneMicroAccessories(
      'minimalist silver analog wristwatch, small gold stud earrings, thin necklace, jade bracelet, blue market ledger'
    ),
    'blue market ledger'
  );
  assert.equal(
    stripFlickerProneMicroAccessories('soft ivory cotton blouse with small pearl stud earrings'),
    'soft ivory cotton blouse'
  );

  // 2) Clause-level apron stripping: zero "gray-" orphan fragment
  assert.equal(
    stripApronFromOutfitEn(
      'soft ivory cotton blouse with clean collar, gray-blue linen apron, tailored warm-taupe straight-leg trousers'
    ),
    'soft ivory cotton blouse with clean collar, tailored warm-taupe straight-leg trousers'
  );
  assert.equal(
    stripApronFromOutfitEn('faded blue kitchen apron over a soft floral home blouse, dark trousers'),
    'soft floral home blouse, dark trousers'
  );

  // 3) Clause-level TV glow & cooler ambient lighting sanitization: zero "sofa area," orphan
  const locLightCheck = sanitizeConflictingTvGlowLighting(
    'Warm overhead tungsten dining lamp casting soft shadows, cooler ambient television glow from the living room sofa area.'
  );
  assert.equal(locLightCheck.hadConflict, true);
  assert.doesNotMatch(locLightCheck.text, /sofa area|television glow|tv glow/i);
  assert.equal(
    locLightCheck.text,
    'Warm overhead tungsten dining lamp casting soft shadows, consistent warm tungsten 3000K indoor lighting, TV switched off'
  );

  const visualStyleCheck = sanitizeConflictingTvGlowLighting(
    'Warm tungsten overhead dining light contrasts against cooler ambient evening light from the living room, creating tense domestic intimacy'
  );
  assert.equal(visualStyleCheck.hadConflict, true);
  assert.doesNotMatch(visualStyleCheck.text, /cooler ambient evening light/i);
  assert.equal(
    visualStyleCheck.text,
    'Consistent warm tungsten 3000K overhead dining light throughout the open-plan space with TV switched off, creating tense domestic intimacy'
  );

  const scene2ALighting = sanitizeSceneActionLightingForMuseAi(
    'CHAR_03 sits quietly on the sofa. Cooler TV glow foreground, warm tungsten dining background.'
  );
  assert.doesNotMatch(scene2ALighting, /Cooler TV glow/i);
  assert.equal(
    scene2ALighting,
    'CHAR_03 sits quietly on the sofa. Soft warm indoor foreground, warm tungsten dining background.'
  );

  assert.equal(
    syncSceneActionFramingForCharacterCount(
      'A tense medium two-shot around the dining table framing both characters.',
      3
    ),
    'A tense medium group shot around the dining table framing all 3 characters.'
  );

  // Full Muse AI pack integration test with COVER + 1A -> 7A legacy saved data
  const legacyImgJson = JSON.stringify({
    core: {
      visual_style_guide:
        'Warm tungsten overhead dining light contrasts against cooler ambient evening light from the living room, creating tense domestic intimacy.',
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Bàn ăn gia đình',
          setting_dna_en: 'Cozy Vietnamese dining room with wooden table and dark cabinet.',
          lighting_time_en:
            'Warm overhead tungsten dining lamp casting soft shadows, cooler ambient television glow from the living room sofa area.',
          key_props_en: 'wooden dining table, smartphone, blue market ledger',
          color_palette_en: 'warm amber, wood brown'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en:
          'CHAR_01 confronts CHAR_02 at the dining table while CHAR_02 stands in her gray-blue linen apron.'
      },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 left, CHAR_02 right',
          base_prompt_en:
            'CHAR_01 questions CHAR_02 while CHAR_02 stands by the table wearing her gray-blue linen apron.'
        },
        {
          scene: 2,
          shot_code: '2A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_03'],
          spatial_blocking: 'CHAR_03 foreground left',
          base_prompt_en:
            'CHAR_03 looks over his shoulder from the sofa. Cooler TV glow foreground, warm tungsten dining background.'
        },
        {
          scene: 3,
          shot_code: '3A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 left, CHAR_02 right',
          base_prompt_en: 'CHAR_02 calmly removes her gray-blue linen apron and sets it aside.'
        },
        {
          scene: 4,
          shot_code: '4A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 left, CHAR_02 right',
          base_prompt_en: 'CHAR_02 sits calmly in her soft ivory cotton blouse across from CHAR_01.'
        },
        {
          scene: 5,
          shot_code: '5A',
          camera_angle: 'closeup_reaction',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          spatial_blocking: 'CHAR_02 center-right',
          base_prompt_en:
            'CHAR_02 holds a glowing smartphone displaying a clean banking statement interface, her index finger pointing firmly at red expense figures.'
        },
        {
          scene: 7,
          shot_code: '7A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02', 'CHAR_03'],
          spatial_blocking: 'CHAR_01 left, CHAR_03 center, CHAR_02 right',
          base_prompt_en:
            'A quiet medium two-shot framing both characters as all three sit at the dining table.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(legacyImgJson, '');
  const chars = [
    makeChar({
      id: 'c1',
      code: 'CHAR_01',
      name: 'Mẹ chồng',
      defaultOutfitEn: 'dark teal linen blouse, small pearl stud earrings',
      signaturePropsEn: 'slim wristwatch'
    }),
    makeChar({
      id: 'c2',
      code: 'CHAR_02',
      name: 'Con dâu',
      defaultOutfitEn:
        'soft ivory cotton blouse with clean collar, gray-blue linen apron, tailored warm-taupe straight-leg trousers',
      signaturePropsEn: 'minimalist silver analog wristwatch, blue market ledger'
    }),
    makeChar({
      id: 'c3',
      code: 'CHAR_03',
      name: 'Chồng',
      defaultOutfitEn: 'navy polo shirt',
      signaturePropsEn: 'minimalist silver analog wristwatch'
    })
  ];

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Một cân thịt bò ba trăm nghìn',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    aspectRatio: '9:16',
    visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '',
    format: 'muse_ai'
  });

  // Assert ZERO broken orphan fragments anywhere in the entire Muse AI export!
  assert.doesNotMatch(pack.fullText, /\bgray-(?=\s|,|\.|$)/i);
  assert.doesNotMatch(pack.fullText, /props:\s*slim\b/i);
  assert.doesNotMatch(pack.fullText, /Accessories:\s*slim\b/i);
  assert.doesNotMatch(pack.fullText, /minimalist silver analog/i);
  assert.doesNotMatch(pack.fullText, /sofa area,/i);
  assert.doesNotMatch(pack.fullText, /Cooler TV glow/i);
  assert.doesNotMatch(pack.fullText, /cooler ambient evening light/i);
  assert.doesNotMatch(pack.fullText, /cooler ambient television glow/i);

  // When all props were stripped (CHAR_01 "slim wristwatch", CHAR_03 "minimalist silver analog wristwatch"),
  // their Part 1 sheets must NOT print empty/dangling "Facial / Ear / Neck Accessories:" or "Signature Props & Accessories:" labels!
  const char1Entry = pack.characters.find((c) => c.code === 'CHAR_01');
  const char3Entry = pack.characters.find((c) => c.code === 'CHAR_03');
  assert.ok(char1Entry && char3Entry);
  assert.doesNotMatch(char1Entry.portraitPromptEn, /Facial \/ Ear \/ Neck Accessories:/);
  assert.doesNotMatch(char1Entry.bodyPromptEn, /Signature Props & Accessories:/);
  assert.doesNotMatch(char3Entry.portraitPromptEn, /Facial \/ Ear \/ Neck Accessories:/);
  assert.doesNotMatch(char3Entry.bodyPromptEn, /Signature Props & Accessories:/);
  // Real prop (blue market ledger on CHAR_02) is preserved
  assert.match(pack.sectionTexts.part4Shots, /props:\s*blue market ledger/i);

  // Visual Style & Part 2 LOC_01 lighting normalized cleanly
  assert.match(
    pack.sectionTexts.part2Locations,
    /Warm overhead tungsten dining lamp casting soft shadows, consistent warm tungsten 3000K indoor lighting, TV switched off/i
  );
  assert.match(
    pack.sectionTexts.part3StyleLock,
    /Consistent warm tungsten 3000K overhead dining light throughout the open-plan space with TV switched off, creating tense domestic intimacy/i
  );
  assert.ok(pack.museSanitizationNotesVi && pack.museSanitizationNotesVi.length >= 1);

  // Exact apron boundary: COVER, 1A, and 3A (the shot where she removes the apron) KEEP "gray-blue linen apron"
  const shotCover = pack.shots.find((s) => s.shotCode === 'COVER');
  const shot1A = pack.shots.find((s) => s.shotCode === '1A');
  const shot2A = pack.shots.find((s) => s.shotCode === '2A');
  const shot3A = pack.shots.find((s) => s.shotCode === '3A');
  const shot4A = pack.shots.find((s) => s.shotCode === '4A');
  const shot5A = pack.shots.find((s) => s.shotCode === '5A');
  const shot7A = pack.shots.find((s) => s.shotCode === '7A');
  assert.ok(shotCover && shot1A && shot2A && shot3A && shot4A && shot5A && shot7A);

  assert.match(shotCover.imagePromptEn, /CHARACTERS IN FRAME[\s\S]*CHAR_02:[^\n]*gray-blue linen apron/i);
  assert.match(shot1A.imagePromptEn, /CHARACTERS IN FRAME[\s\S]*CHAR_02:[^\n]*gray-blue linen apron/i);
  assert.match(shot3A.imagePromptEn, /CHARACTERS IN FRAME[\s\S]*CHAR_02:[^\n]*gray-blue linen apron/i);

  // Shot 2A SCENE & ACTION cleaned from "Cooler TV glow foreground" -> "Soft warm indoor foreground"
  assert.match(shot2A.imagePromptEn, /Soft warm indoor foreground, warm tungsten dining background/i);
  assert.doesNotMatch(shot2A.imagePromptEn, /props:\s*minimalist/i);

  // Shots AFTER 3A (4A, 5A, 7A) strip "gray-blue linen apron" cleanly with zero "gray-" residue
  for (const postShot of [shot4A, shot5A, shot7A]) {
    assert.doesNotMatch(postShot.imagePromptEn, /CHARACTERS IN FRAME[\s\S]*CHAR_02:[^\n]*apron/i);
    assert.match(
      postShot.imagePromptEn,
      /CHAR_02:[^\n]*soft ivory cotton blouse with clean collar, tailored warm-taupe straight-leg trousers/i
    );
  }

  // Shot 5A phone screen UI sanitized cleanly
  assert.match(
    shot5A.imagePromptEn,
    /CHAR_02 holds a smartphone angled away from the camera with its screen hidden from view for post-production overlay\./
  );
  assert.doesNotMatch(shot5A.imagePromptEn, /displaying a holding|red expense figures/i);

  // Shot 7A (3 characters): SCENE & ACTION rewrites "medium two-shot" -> "medium group shot"
  assert.doesNotMatch(shot7A.imagePromptEn, /medium two-shot|two-shot framing both/i);
  assert.match(shot7A.imagePromptEn, /medium group shot framing all 3 characters/i);
});

// GROUP 8: Muse AI 2-Mode Export (agent_workflow vs single_shot) + UNIVERSAL_MUSE_WORKFLOW_V2
test('Group 8: Muse AI agent_workflow prepends exact UNIVERSAL_MUSE_WORKFLOW_V2 and compacts shots to INHERITED LOCKS while single_shot stays backward-compatible', () => {
  const imgJson = JSON.stringify({
    core: {
      visual_style_guide: 'Naturalistic Vietnamese cinema, 35mm realism, warm tungsten lighting.',
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Hành lang chung cư',
          setting_dna_en: 'Narrow tiled apartment hallway with wooden doors and rain-streaked balcony window.',
          lighting_time_en: 'Overcast late afternoon corridor fluorescent light',
          key_props_en: 'shoe rack, metal mailbox',
          color_palette_en: 'muted slate gray, warm wood brown'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_prompt_en: 'CHAR_01 and CHAR_02 face each other in tense silence in the rain-soaked hallway.',
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 on frame left facing right, CHAR_02 on frame right facing left',
          base_prompt_en: 'Rain-soaked CHAR_01 drops a crumpled envelope while CHAR_02 freezes.'
        },
        {
          scene: 2,
          shot_code: '2A',
          camera_angle: 'closeup_reaction',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          spatial_blocking: 'CHAR_02 on frame right looking left',
          base_prompt_en: 'Tight reaction on CHAR_02 with trembling eyes.'
        }
      ]
    }
  });

  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          characters_present: ['CHAR_01', 'CHAR_02'],
          duration_sec: 5,
          speech_mode: 'silent',
          motion_prompt_en: 'CHAR_01 steps forward slightly while rain drips from her hair, CHAR_02 holds her breath.'
        },
        {
          scene: 2,
          shot_code: '2A',
          characters_present: ['CHAR_02'],
          duration_sec: 5,
          speech_mode: 'silent',
          motion_prompt_en: 'CHAR_02 blinks slowly as tears well in her eyes.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ', defaultOutfitEn: 'navy raincoat over gray blouse' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'Con gái', defaultOutfitEn: 'beige cardigan and jeans' })
  ];
  const styleLock = {
    enabled: true,
    styleNameVi: 'Điện ảnh thực tế',
    visualStyleEn: '35mm anamorphic handheld realism',
    cameraLensEn: '50mm natural depth of field',
    lightingColorGradeEn: 'overcast cool-warm corridor balance, muted slate and warm tungsten',
    updatedAt: '2026-06-01T00:00:00.000Z'
  };

  // Default mode (omitted) stays 'single_shot' for 100% backward compatibility
  const singlePack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Phong bì dưới mưa',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '',
    format: 'muse_ai',
    chainPreviousShot: true
  });

  assert.equal(singlePack.museExportMode, 'single_shot');
  assert.ok(!singlePack.fullText.startsWith(UNIVERSAL_MUSE_WORKFLOW_V2));
  assert.match(singlePack.sectionTexts.part4Shots, /CHARACTERS IN FRAME \(LOCKED IDENTITY & OUTFIT\):/);
  assert.match(singlePack.sectionTexts.part4Shots, /MASTER STYLE & COLOR LOCK:/);
  assert.equal(singlePack.estimatedTokens, Math.round(singlePack.fullText.length / 4));

  // Agent Workflow mode prepends verbatim UNIVERSAL_MUSE_WORKFLOW_V2 & compacts every shot
  const agentPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Phong bì dưới mưa',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    chainPreviousShot: true
  });

  assert.equal(agentPack.museExportMode, 'agent_workflow');
  assert.ok(agentPack.fullText.startsWith(`${UNIVERSAL_MUSE_WORKFLOW_V2}\n\n`));
  assert.equal(agentPack.estimatedTokens, Math.round(agentPack.fullText.length / 4));

  // Part 4 in agent_workflow removes repeated character/environment/style dumps and uses INHERITED LOCKS
  assert.doesNotMatch(agentPack.sectionTexts.part4Shots, /CHARACTERS IN FRAME \(LOCKED IDENTITY & OUTFIT\):/);
  assert.doesNotMatch(agentPack.sectionTexts.part4Shots, /LOCKED ENVIRONMENT \(/);
  assert.doesNotMatch(agentPack.sectionTexts.part4Shots, /LIGHTING & BOKEH BACKGROUND \(/);
  assert.doesNotMatch(agentPack.sectionTexts.part4Shots, /VISUAL STYLE & LIGHTING:/);
  assert.doesNotMatch(agentPack.sectionTexts.part4Shots, /MASTER STYLE & COLOR LOCK:/);

  for (const shot of agentPack.shots) {
    assert.match(
      shot.imagePromptEn,
      /INHERITED LOCKS: Cast DNA & outfits per PHẦN 1 \([^)]+\) — overridden by any state\/wardrobe change in SCENE & ACTION \| Environment: .+ \| Style & Lighting: Master Lock \(PHẦN 3\)/
    );
    assert.match(shot.imagePromptEn, /SCENE & ACTION \(/);
  }
  const shot2A = agentPack.shots.find((s) => s.shotCode === '2A');
  assert.ok(shot2A);
  assert.match(shot2A.imagePromptEn, /Reference Mapping:/);
  assert.match(shot2A.imagePromptEn, /CONTINUITY FROM 1A:/);
  assert.match(agentPack.sectionTexts.part4Shots, /\[MUSE AI VIDEO MOTION PROMPT — SILENT RENDER\]/);
  // Part 4 alone in agent_workflow is significantly more compact than single_shot
  assert.ok(agentPack.sectionTexts.part4Shots.length < singlePack.sectionTexts.part4Shots.length);
});

// GROUP 9: Bug #1 — 45-word clause-boundary truncation for Muse AI motion prompt
test('Group 9: Muse AI motion prompt preserves up to 45 words and rolls back cleanly to clause boundary when exceeding 45 words', () => {
  const ch = makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ' });
  const mediumAction38Words =
    'CHAR_01 slowly lifts the damp blue notebook from the wooden dining table, pauses to examine the ink smudge on the corner, inhales softly with tired eyes, and sets the ledger down carefully beside the ceramic teacup without rushing.';
  const longAction55Words =
    'CHAR_01 slowly lifts the damp blue notebook from the wooden dining table, pauses to examine the ink smudge on the corner, inhales softly with tired eyes, and sets the ledger down carefully beside the ceramic teacup, then glances toward the hallway doorway as distant rain taps gently against the closed glass windowpane outside tonight.';

  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01'], base_prompt_en: 'CHAR_01 at table' },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_01'], base_prompt_en: 'CHAR_01 at table long' }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            duration_sec: 5,
            speech_mode: 'silent',
            motion_prompt_en: mediumAction38Words
          },
          {
            scene: 2,
            shot_code: '2A',
            characters_present: ['CHAR_01'],
            duration_sec: 5,
            speech_mode: 'silent',
            motion_prompt_en: longAction55Words
          }
        ]
      }
    })
  );

  // 38-word action is preserved completely (no 30-word mid-sentence cut!)
  const motion1A = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [ch],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(motion1A.includes('beside the ceramic teacup without rushing.'));

  // 55-word action rolls back cleanly to the comma after "ceramic teacup" (well past 60% of the 45-word slice)
  const motion2A = buildSyncedMotionPromptEn({
    frame: synced.frames[1],
    matchedCharacters: [ch],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(
    motion2A.includes(
      'beside the ceramic teacup. Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame'
    ),
    `Expected clean clause-boundary rollback before Locked tripod camera lock, got:\n${motion2A}`
  );
  assert.doesNotMatch(motion2A, /distant rain taps/);
});

// GROUP 10: Bug #2 — Strip "props: none" & gate single-character mouth lock
test('Group 10: strips placeholder props like "none" across Part 1 & Part 4, and omits "Others keep mouths closed." on 1-character shots', () => {
  assert.equal(normalizeMeaningfulPropsEn('none'), '');
  assert.equal(normalizeMeaningfulPropsEn('None.'), '');
  assert.equal(normalizeMeaningfulPropsEn('N/A'), '');
  assert.equal(normalizeMeaningfulPropsEn('no props'), '');
  assert.equal(normalizeMeaningfulPropsEn('-'), '');
  assert.equal(normalizeMeaningfulPropsEn('blue market ledger.'), 'blue market ledger');

  const chSolo = makeChar({
    id: 'c1',
    code: 'CHAR_01',
    name: 'Mẹ',
    signaturePropsEn: 'none',
    voiceAccentEn: 'Northern Vietnamese accent'
  });
  const chTwo = makeChar({
    id: 'c2',
    code: 'CHAR_02',
    name: 'Con dâu',
    signaturePropsEn: 'None.'
  });

  const portrait = buildCharacterPortraitPromptEn(chSolo, { museAiMode: true });
  const body = buildCharacterBodyTurnaroundPromptEn(chSolo, undefined, { museAiMode: true });
  assert.doesNotMatch(portrait, /Facial \/ Ear \/ Neck Accessories:|none/i);
  assert.doesNotMatch(body, /Signature Props & Accessories:|none/i);

  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01'], base_prompt_en: 'CHAR_01 speaks alone' },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_01', 'CHAR_02'], base_prompt_en: 'CHAR_01 speaks to CHAR_02' }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            duration_sec: 5,
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_01',
            spoken_line_vi: 'Mẹ chỉ muốn hỏi cho rõ thôi.',
            delivery_tone_en: 'calm firm tone',
            motion_prompt_en: 'CHAR_01 speaks calmly.'
          },
          {
            scene: 2,
            shot_code: '2A',
            characters_present: ['CHAR_01', 'CHAR_02'],
            duration_sec: 5,
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_01',
            spoken_line_vi: 'Con giải thích đi.',
            delivery_tone_en: 'stern tone',
            motion_prompt_en: 'CHAR_01 addresses CHAR_02 steadily.'
          }
        ]
      }
    })
  );

  const framePromptSolo = buildExternalRenderPromptForFrame({
    frame: synced.frames[0],
    characters: [chSolo],
    aspectRatio: '9:16',
    museAiMode: true
  });
  assert.doesNotMatch(framePromptSolo.promptEn, /props:\s*none/i);

  // 1-character Native Audio & External Dubbing: NO "Others keep mouths closed" / "listeners"
  const soloNative = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [chSolo],
    allCharacters: [chSolo, chTwo],
    matchedLocation: null,
    audioMode: 'veo3_native_lipsync',
    exportFormat: 'muse_ai'
  });
  assert.doesNotMatch(soloNative, /Others keep mouths closed/i);

  const soloDubbing = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [chSolo],
    allCharacters: [chSolo, chTwo],
    matchedLocation: null,
    audioMode: 'external_dubbing',
    exportFormat: 'muse_ai'
  });
  assert.doesNotMatch(soloDubbing, /listeners stay quiet/i);

  // 2-character Native Audio & External Dubbing: KEEPS "Others keep mouths closed." / "listeners"
  const duoNative = buildSyncedMotionPromptEn({
    frame: synced.frames[1],
    matchedCharacters: [chSolo, chTwo],
    allCharacters: [chSolo, chTwo],
    matchedLocation: null,
    audioMode: 'veo3_native_lipsync',
    exportFormat: 'muse_ai'
  });
  assert.match(duoNative, /Others \(CHAR_02 in dark teal blouse\) keep mouths closed\./);

  const duoDubbing = buildSyncedMotionPromptEn({
    frame: synced.frames[1],
    matchedCharacters: [chSolo, chTwo],
    allCharacters: [chSolo, chTwo],
    matchedLocation: null,
    audioMode: 'external_dubbing',
    exportFormat: 'muse_ai'
  });
  assert.match(duoDubbing, /listeners stay quiet with mouths closed\./);
});

// GROUP 11: Bug #3 — Accurate left/right standing extraction (before & after CHAR_xx, gaze stripped, non-crossing)
test('Group 11: extractCharacterSidesFromText distinguishes standing position (before & after CHAR_xx) from gaze/pointing direction and eliminates false blocking_drift', () => {
  // After CHAR_xx with opposing gaze direction
  const afterGaze = extractCharacterSidesFromText('CHAR_01 on frame left facing right');
  assert.equal(afterGaze.get('CHAR_01'), 'left');

  // Before CHAR_xx with opposing gaze direction
  const beforeGaze = extractCharacterSidesFromText('On frame left, wet CHAR_01 stands looking slightly toward frame right.');
  assert.equal(beforeGaze.get('CHAR_01'), 'left');

  // Must NOT bleed CHAR_01's standing side onto a subsequent CHAR_02 without a side
  const nonCrossing = extractCharacterSidesFromText('CHAR_01 on frame left, CHAR_02 stands quietly.');
  assert.equal(nonCrossing.get('CHAR_01'), 'left');
  assert.equal(nonCrossing.get('CHAR_02'), undefined);

  // Both characters with standing sides before CHAR_xx and opposing gaze directions
  const dualBefore = extractCharacterSidesFromText(
    'On frame left, wet CHAR_01 points toward frame right while on frame right, CHAR_02 looks left.'
  );
  assert.equal(dualBefore.get('CHAR_01'), 'left');
  assert.equal(dualBefore.get('CHAR_02'), 'right');

  // End-to-end 6a <-> 6b alignment: gaze direction must NOT trigger false blocking_drift,
  // while an actual standing-side flip MUST still trigger blocking_drift
  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01', 'CHAR_02'],
            spatial_blocking: 'CHAR_01 on frame left facing right, CHAR_02 on frame right facing left',
            base_prompt_en: 'Two characters in hallway'
          },
          {
            scene: 2,
            shot_code: '2A',
            characters_present: ['CHAR_01'],
            spatial_blocking: 'On frame left, wet CHAR_01 faces right',
            base_prompt_en: 'Wet CHAR_01 on left'
          }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01', 'CHAR_02'],
            motion_prompt_en: 'On frame left, wet CHAR_01 glances right while CHAR_02 on frame right nods toward frame left.'
          },
          {
            scene: 2,
            shot_code: '2A',
            characters_present: ['CHAR_01'],
            motion_prompt_en: 'On frame right, CHAR_01 steps forward slowly.'
          }
        ]
      }
    })
  );

  const alignment = validateImageVideoPackAlignment({ frames: synced.frames });
  assert.ok(!alignment.issues.some((i) => i.shotCode === '1A' && i.kind === 'blocking_drift'));
  assert.ok(alignment.issues.some((i) => i.shotCode === '2A' && i.kind === 'blocking_drift'));
});

// GROUP 12: Bug #4 — Empty Plate PHẦN 2 strips human portrait/expression clauses from style only, preserving "portrait lens" & set architecture/props
test('Group 12: stripHumanPortraitClausesForEmptyPlate cleans VISUAL STYLE / STYLE & COLOR LOCK in PHẦN 2 while preserving portrait lens and untouched set architecture/props', () => {
  const cleanedStyle = stripHumanPortraitClausesForEmptyPlate(
    'Cinematic 35mm realism, shot on 85mm portrait lens, warm tungsten lighting highlighting raw facial expressions and authentic skin texture, close-up portrait framing, natural facial features.'
  );
  assert.match(cleanedStyle, /Cinematic 35mm realism/);
  assert.match(cleanedStyle, /85mm portrait lens/);
  assert.match(cleanedStyle, /warm tungsten lighting/);
  assert.doesNotMatch(cleanedStyle, /facial expressions|skin texture|close-up portrait|facial features/i);

  const emptyPlate = buildEmptyLocationPlatePromptEn(
    {
      code: 'LOC_01',
      nameVi: 'Phòng khách',
      settingDnaEn: 'Vietnamese living room with wooden altar cabinet and tiled floor.',
      lightingTimeEn: 'Warm 3000K tungsten ceiling lamp',
      keyPropsEn: 'wooden tea table, vintage framed family portrait on wall',
      colorPaletteEn: 'warm teak wood, soft cream'
    },
    {
      aspectRatio: '9:16',
      format: 'muse_ai',
      visualStyleGuide:
        'Naturalistic drama look, shot on 50mm portrait lens, warm indoor color grade, raw facial expressions, realistic skin texture, close-up portrait mood.'
    }
  );

  // VISUAL STYLE cleaned while keeping "50mm portrait lens"
  assert.match(emptyPlate, /VISUAL STYLE:\n[^\n]*50mm portrait lens/);
  assert.doesNotMatch(emptyPlate, /VISUAL STYLE:\n[^\n]*(?:facial expressions|skin texture|close-up portrait)/i);
  // FIXED SET PROPS untouched (still keeps "framed family portrait on wall")
  assert.match(emptyPlate, /FIXED SET PROPS:\n[^\n]*vintage framed family portrait on wall/);

  // STYLE & COLOR LOCK also cleaned while preserving portrait lens
  const emptyPlateWithLock = buildEmptyLocationPlatePromptEn(
    {
      code: 'LOC_02',
      nameVi: 'Hành lang',
      settingDnaEn: 'Tiled hallway.',
      lightingTimeEn: 'Overcast daylight',
      keyPropsEn: 'metal mailbox',
      colorPaletteEn: 'cool slate'
    },
    {
      aspectRatio: '9:16',
      format: 'muse_ai',
      styleLock: {
        enabled: true,
        styleNameVi: 'Realistic',
        visualStyleEn: '35mm realism, emphasizing raw facial expressions and skin pores',
        cameraLensEn: '85mm portrait lens with natural bokeh',
        lightingColorGradeEn: 'cool overcast daylight, crisp close-up portrait finish',
        updatedAt: '2026-06-01T00:00:00.000Z'
      }
    }
  );
  assert.match(emptyPlateWithLock, /STYLE & COLOR LOCK:\n[^\n]*85mm portrait lens/);
  assert.doesNotMatch(
    emptyPlateWithLock,
    /STYLE & COLOR LOCK:\n[^\n]*(?:facial expressions|skin pores|close-up portrait)/i
  );
});

// GROUP 13: Dynamic vs Static camera movement lock clause for Muse AI
test('Group 13: hasDynamicCameraMovement & Muse AI Start Frame lock clause adapt to dynamic camera motion without false positives on negations or human/prop actions', () => {
  // Direct helper assertions
  assert.equal(hasDynamicCameraMovement('Static medium two-shot', 'CHAR_01 nods calmly.'), false);
  assert.equal(hasDynamicCameraMovement('Locked tripod shot', 'CHAR_01 exhales slowly.'), false);
  assert.equal(hasDynamicCameraMovement('Very slow push-in close-up', 'CHAR_01 stares in silence.'), true);
  assert.equal(hasDynamicCameraMovement('Gentle dolly in', ''), true);
  assert.equal(hasDynamicCameraMovement('Smooth pan right', ''), true);
  assert.equal(hasDynamicCameraMovement('Handheld follow shot', ''), true);
  assert.equal(hasDynamicCameraMovement('', 'Camera slowly pans right across the wooden table.'), true);
  assert.equal(hasDynamicCameraMovement('', 'Slow tracking shot following CHAR_01 down the corridor.'), true);
  assert.equal(hasDynamicCameraMovement('', 'Subtle push-in as CHAR_01 lowers the ledger.'), true);

  // Negations and static phrases stay false
  assert.equal(hasDynamicCameraMovement('', 'Camera remains locked, no zoom, CHAR_01 blinks slowly.'), false);
  assert.equal(hasDynamicCameraMovement('Static', 'No pan or tilt, no camera movement, steady framing.'), false);
  assert.equal(hasDynamicCameraMovement('No zoom, stationary frame', 'Without dolly or tracking.'), false);

  // Ambiguous action/prop words without camera context stay false
  assert.equal(hasDynamicCameraMovement('', 'Slight head tilt from CHAR_01 while listening calmly.'), false);
  assert.equal(hasDynamicCameraMovement('Static', 'CHAR_01 tilts his chin up with quiet pride.'), false);
  assert.equal(hasDynamicCameraMovement('', 'CHAR_02 holds a pan over the warm kitchen stove.'), false);

  // End-to-end buildSyncedMotionPromptEn (muse_ai) verification for Case 1, Case 2, Case 3 + no-character dynamic shot
  const ch = makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ chồng' });
  const ch2 = makeChar({ id: 'c2', code: 'CHAR_02', name: 'Con dâu' });
  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01', 'CHAR_02'], base_prompt_en: 'Two-shot at table' },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_01'], base_prompt_en: 'Close-up of CHAR_01' },
          { scene: 3, shot_code: '3A', characters_present: ['CHAR_01'], base_prompt_en: 'Static reaction of CHAR_01' },
          { scene: 4, shot_code: '4A', characters_present: [], base_prompt_en: 'Empty table close-up' }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01', 'CHAR_02'],
            camera_movement: 'Static medium two-shot',
            speech_mode: 'silent',
            motion_prompt_en: 'CHAR_01 sets the cup down gently while CHAR_02 listens.'
          },
          {
            scene: 2,
            shot_code: '2A',
            characters_present: ['CHAR_01'],
            camera_movement: 'Very slow push-in close-up',
            speech_mode: 'silent',
            motion_prompt_en: 'CHAR_01 holds her gaze with quiet resolve.'
          },
          {
            scene: 3,
            shot_code: '3A',
            characters_present: ['CHAR_01'],
            camera_movement: '',
            speech_mode: 'silent',
            motion_prompt_en: 'Camera remains locked with no zoom as CHAR_01 tilts his chin up and holds a pan calmly.'
          },
          {
            scene: 4,
            shot_code: '4A',
            characters_present: [],
            camera_movement: 'Slow pull back',
            speech_mode: 'silent',
            motion_prompt_en: 'Steam rises softly from the teacup.'
          }
        ]
      }
    })
  );

  // Case 1: Static shot uses Anti-Drift Tripod Lock ("Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame shot size...")
  const staticMotion = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [ch, ch2],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(
    staticMotion.includes(
      'Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame shot size, left-to-right blocking, and CHAR_01, CHAR_02 appearance steadily.'
    ),
    `Expected Anti-Drift Tripod static lock clause, got:\n${staticMotion}`
  );

  // Case 2: Dynamic shot from frame.videoPrompt.cameraMovement switches to "Start from the exact Start Frame framing..."
  const dynamicMotion = buildSyncedMotionPromptEn({
    frame: synced.frames[1],
    matchedCharacters: [ch],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(
    dynamicMotion.includes(
      'Start from the exact Start Frame framing, keeping left-to-right blocking and CHAR_01 appearance consistent throughout the camera movement.'
    ),
    `Expected dynamic lock clause, got:\n${dynamicMotion}`
  );
  assert.doesNotMatch(dynamicMotion, /Locked tripod camera with zero unintended zoom/);

  // Case 3: Empty camera_movement + negated zoom + human/prop tilt/pan stays static
  const negatedMotion = buildSyncedMotionPromptEn({
    frame: synced.frames[2],
    matchedCharacters: [ch],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(
    negatedMotion.includes(
      'Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame shot size, left-to-right blocking, and CHAR_01 appearance steadily.'
    ),
    `Expected Anti-Drift Tripod static lock clause for negated/prop motion, got:\n${negatedMotion}`
  );

  // Case 4: Dynamic shot with 0 characters + explicit cameraMovement override works cleanly
  const noCharDynamicMotion = buildSyncedMotionPromptEn({
    frame: synced.frames[3],
    matchedCharacters: [],
    matchedLocation: null,
    audioMode: 'silent_render',
    exportFormat: 'muse_ai'
  });
  assert.ok(
    noCharDynamicMotion.includes(
      'Start from the exact Start Frame framing, keeping left-to-right blocking consistent throughout the camera movement.'
    )
  );
});

// GROUP 14: Muse Cinematic Continuity & Realism Upgrade (v2.1, MuseVoiceAccent dedup & auto fallback, isIndoorQuietEnvironment incidental views, combined Static Wetness + Indoor Room Tone)
test('Group 14: Muse AI v2.1 workflow, voice accent lock (dedup + auto fallback), indoor room tone with incidental exterior views, and merged static wetness guard', () => {
  // 1. UNIVERSAL_MUSE_WORKFLOW_V2 upgraded to v2.1 with alias UNIVERSAL_MUSE_WORKFLOW_V2_1
  assert.equal(UNIVERSAL_MUSE_WORKFLOW_V2, UNIVERSAL_MUSE_WORKFLOW_V2_1);
  assert.match(UNIVERSAL_MUSE_WORKFLOW_V2, /UNIVERSAL MUSE AI WORKFLOW v2\.1/);
  assert.match(UNIVERSAL_MUSE_WORKFLOW_V2, /State Anchor Face & Set Lock/);
  assert.match(UNIVERSAL_MUSE_WORKFLOW_V2, /180° Background Continuity on Close-Ups/);
  assert.match(UNIVERSAL_MUSE_WORKFLOW_V2, /GATE 4 .*verify regional accent\/timbre.*SỬA \[ID\]/);

  // 2. resolveEffectiveMuseVoiceAccentEn priority + stripDuplicateAccentFromToneEn
  assert.equal(
    resolveEffectiveMuseVoiceAccentEn({
      museVoiceAccent: 'southern',
      characterVoiceAccentEn: 'Northern Vietnamese accent',
      voiceoverSpeakingStylePrompt: 'Giọng Bắc trầm ấm'
    }),
    'Southern Vietnamese accent'
  );
  assert.equal(
    resolveEffectiveMuseVoiceAccentEn({
      museVoiceAccent: 'auto',
      characterVoiceAccentEn: '',
      voiceoverSpeakingStylePrompt: 'Giọng miền Bắc nhẹ nhàng'
    }),
    'Northern Vietnamese accent'
  );
  // Multi-region speaking_style_prompt -> auto returns empty so minimal fallback lock kicks in
  assert.equal(
    resolveEffectiveMuseVoiceAccentEn({
      museVoiceAccent: 'auto',
      characterVoiceAccentEn: '',
      voiceoverSpeakingStylePrompt: 'Mẹ giọng Bắc, con dâu giọng Nam'
    }),
    ''
  );
  assert.equal(
    stripDuplicateAccentFromToneEn('Northern Vietnamese accent, cold restrained delivery'),
    'cold restrained delivery'
  );

  // 3. isIndoorQuietEnvironment prioritizes primary indoor LOC_xx and ignores incidental doorway/window views
  assert.equal(
    isIndoorQuietEnvironment({
      location: {
        id: 'LOC_01',
        nameVi: 'Phòng khách nhà cũ',
        settingDnaEn:
          'Traditional Vietnamese living room with wooden altar cabinet, open doorway leading to the yard, and a window overlooking the street.',
        lightingTimeEn: 'Warm 3000K indoor ceiling light'
      }
    }),
    true
  );
  assert.equal(
    isIndoorQuietEnvironment({
      location: {
        id: 'LOC_02',
        nameVi: 'Sân ngoài trời',
        settingDnaEn: 'Outdoor brick courtyard under overcast afternoon sky.',
        lightingTimeEn: 'Natural daylight'
      }
    }),
    false
  );
  assert.equal(
    isIndoorQuietEnvironment({
      location: {
        id: 'LOC_01',
        nameVi: 'Phòng khách',
        settingDnaEn: 'Living room interior with heavy rainstorm and birds chirping outside.',
        lightingTimeEn: 'Overcast rainy afternoon light'
      }
    }),
    false
  );

  // 4. needsStaticIndoorWetnessGuard: true for already-wet indoors, false for active splashing or outdoors
  assert.equal(
    needsStaticIndoorWetnessGuard({
      isIndoor: true,
      text: 'CHAR_01 stands soaked with wet hair and damp clothing in the living room.'
    }),
    true
  );
  assert.equal(
    needsStaticIndoorWetnessGuard({
      isIndoor: true,
      text: 'CHAR_02 splashes water from a bucket onto CHAR_01 in the living room.'
    }),
    false
  );
  assert.equal(
    needsStaticIndoorWetnessGuard({
      isIndoor: false,
      text: 'CHAR_01 stands soaked in the outdoor courtyard.'
    }),
    false
  );

  // 5. End-to-end buildMultiPlatformExternalRenderPack + buildSyncedMotionPromptEn verification:
  //    - Combined Static Wetness + Indoor Room Tone merges cleanly with ONLY ONE "no rain"
  //    - Accent dedup + tight pacing + auto fallback lock
  const ch1 = makeChar({ id: 'c1', code: 'CHAR_01', name: 'Lan', voiceAccentEn: '' });
  const ch2 = makeChar({ id: 'c2', code: 'CHAR_02', name: 'Mẹ chồng', voiceAccentEn: '' });
  const indoorLoc = {
    id: 'LOC_01',
    nameVi: 'Phòng khách',
    settingDnaEn:
      'Vietnamese living room with wooden ancestral altar, open doorway leading to the yard, and window overlooking the street.',
    lightingTimeEn: 'Warm 3000K indoor tungsten lamp'
  };

  const synced = syncImageAndVideoStoryboards(
    JSON.stringify({
      platform: {
        aspect_ratio: '9:16',
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            location_id: 'LOC_01',
            characters_present: ['CHAR_01', 'CHAR_02'],
            base_prompt_en:
              'CHAR_01 stands soaked with wet hair and damp heavy opaque white polo shirt indoors facing CHAR_02.'
          }
        ]
      }
    }),
    JSON.stringify({
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            location_id: 'LOC_01',
            characters_present: ['CHAR_01', 'CHAR_02'],
            camera_movement: 'Static locked tripod',
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_01',
            spoken_line_vi: 'Con không làm gì sai cả.',
            delivery_tone_en: 'Northern Vietnamese accent, trembling restrained voice',
            motion_prompt_en: 'CHAR_01 holds her gaze steadily while trembling slightly.'
          }
        ]
      }
    })
  );

  // Case A: Explicit Northern accent -> strips duplicate "Northern Vietnamese accent" from tone, merges Static Wetness + Indoor Room Tone with 1 "no rain"
  const packNorthern = buildMultiPlatformExternalRenderPack({
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    museVoiceAccent: 'northern',
    motionAudioMode: 'veo3_native_lipsync',
    frames: synced.frames,
    characters: [ch1, ch2],
    sceneBible: [indoorLoc],
    aspectRatio: '9:16'
  });

  const shot1 = packNorthern.shots[0];
  assert.match(
    shot1.imagePromptEn,
    /Already wet indoors under a dry ceiling, no falling water or rain\./
  );
  assert.match(
    shot1.motionPromptEn,
    /Single speaker CHAR_01 \(in dark teal blouse\) speaks in consistent Northern Vietnamese accent \(consistent voice timbre across shots, trembling restrained voice\): "Con không làm gì sai cả\."\./
  );
  assert.match(
    shot1.motionPromptEn,
    /Starts speaking promptly with tight natural pacing, no long silent pauses\./
  );
  assert.match(
    shot1.motionPromptEn,
    /Already wet indoors under a dry ceiling, no falling water or rain\./
  );
  assert.match(
    shot1.motionPromptEn,
    /Quiet indoor room tone only, clean dialogue, no birdsong, no background music\./
  );
  // Critical Refinement #1: "no rain" must appear AT MOST ONCE (not repeated twice!)
  const noRainMatches = shot1.motionPromptEn.match(/no\s+(?:falling\s+water\s+or\s+)?rain/gi) || [];
  assert.equal(
    noRainMatches.length,
    1,
    `Expected exactly 1 "no rain" occurrence when Static Wetness + Indoor Room Tone combine, got ${noRainMatches.length} in:\n${shot1.motionPromptEn}`
  );
  // Duplicate accent phrase was stripped from tone bracket
  const northernMatches = shot1.motionPromptEn.match(/Northern Vietnamese accent/gi) || [];
  assert.equal(northernMatches.length, 1);

  // Case B: museVoiceAccent === 'auto' with multi-region / ambiguous voiceover -> keeps minimal accent+timbre lock
  const motionAutoFallback = buildSyncedMotionPromptEn({
    frame: synced.frames[0],
    matchedCharacters: [ch1, ch2],
    allCharacters: [ch1, ch2],
    matchedLocation: indoorLoc,
    audioMode: 'veo3_native_lipsync',
    exportFormat: 'muse_ai',
    museVoiceAccent: 'auto',
    voiceoverSpeakingStylePrompt: 'Mẹ giọng Bắc, con dâu giọng Nam'
  });
  assert.match(
    motionAutoFallback,
    /Single speaker CHAR_01 \(in dark teal blouse\) speaks in Vietnamese \(consistent Vietnamese voice accent and timbre across all shots, trembling restrained voice\):/
  );

  // Case C: Mid-clause regional accent stripping leaves clean punctuation (no "angry , sharp")
  assert.equal(
    stripDuplicateAccentFromToneEn('angry Northern Vietnamese accent, sharp scolding tone'),
    'angry, sharp scolding tone'
  );
});

// GROUP 15: Muse AI agent_workflow v2.2 — PHASE 5 + PHẦN 5: POST-PRODUCTION SPEC
test('Group 15: Muse AI agent_workflow v2.2 integrates PHASE 5 & PHẦN 5 cleanly across all 5 enable/disable/fallback modes with 100% backward compatibility', () => {
  assert.equal(MUSE_INCLUDE_PHASE5_STORAGE_KEY, 'muse_include_phase5');
  assert.equal(getMuseWorkflowTemplate(), UNIVERSAL_MUSE_WORKFLOW_V2);
  assert.equal(getMuseWorkflowTemplate({ includePhase5: false }), UNIVERSAL_MUSE_WORKFLOW_V2);
  assert.equal(getMuseWorkflowTemplate({ includePhase5: true }), UNIVERSAL_MUSE_WORKFLOW_V2_2);
  assert.doesNotMatch(UNIVERSAL_MUSE_WORKFLOW_V2, /PHASE 5|SỬA FINAL/i);

  const imgJson = JSON.stringify({
    core: {
      visual_style_guide: 'Warm 3000K Vietnamese indoor family drama.',
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Phòng khách',
          setting_dna_en: 'Vietnamese living room indoors with wooden tea table and tiled floor.',
          lighting_time_en: 'Warm 3000K indoor ceiling light'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        base_prompt_en: 'Dramatic medium shot of CHAR_01 and CHAR_02 in LOC_01.',
        overlay_text_vi: 'Bát nước lạnh trong phòng khách',
        text_position: 'top_safe',
        composition_notes: 'Chừa khoảng thoáng phía trên'
      },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 on frame left, CHAR_02 on frame right',
          base_prompt_en: 'CHAR_01 holds a heavy metal water bucket with both hands near CHAR_02.'
        },
        {
          scene: 2,
          shot_code: '2A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          spatial_blocking: 'CHAR_02 centered in living room',
          base_prompt_en: 'CHAR_02 stands drenched indoors staring steadily forward.'
        }
      ]
    }
  });

  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          duration_sec: 5,
          camera_movement: 'Static locked tripod',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          spoken_line_vi: 'Cô còn dám cãi à?',
          delivery_tone_en: 'sharp scolding tone',
          motion_prompt_en: 'CHAR_01 swings the heavy bucket with both hands and splashes water toward CHAR_02.'
        },
        {
          scene: 2,
          shot_code: '2A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          duration_sec: 5,
          camera_movement: 'Very slow push-in',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_02',
          spoken_line_vi: 'Con không làm sai điều gì cả.',
          delivery_tone_en: 'restrained trembling tone',
          motion_prompt_en: 'CHAR_02 lifts her chin steadily with quiet resolve.'
        }
      ]
    }
  });

  const syncedWith6b = syncImageAndVideoStoryboards(imgJson, vidJson);
  const syncedImageOnly = syncImageAndVideoStoryboards(imgJson, '');
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ chồng', voiceAccentEn: 'Northern Vietnamese accent' }),
    makeChar({ id: 'c2', code: 'CHAR_02', name: 'Con dâu', voiceAccentEn: 'Northern Vietnamese accent' })
  ];
  const sceneBible = syncedWith6b.imageStatus.ok ? syncedWith6b.imageStatus.sceneBible : [];

  // 1. agent_workflow + has 6b + includeMusePhase5PostSpec: true -> v2.2 + PHASE 5 + PHẦN 5
  const packPhase5On = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Tập 1: Bát nước lạnh trong phòng khách',
    hookTitle: 'Bát nước lạnh trong phòng khách',
    backgroundMusic: 'Piano trầm căng thẳng · 78 BPM',
    assemblyNotes: 'Cắt đúng đỉnh hất nước 1A -> 2A.',
    frames: syncedWith6b.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    includeMusePhase5PostSpec: true
  });

  assert.ok(packPhase5On.fullText.startsWith(`${UNIVERSAL_MUSE_WORKFLOW_V2_2}\n\n`));
  assert.match(packPhase5On.fullText, /PHASE 5/);
  assert.match(packPhase5On.fullText, /FINAL_PUBLISH\.mp4/);
  assert.match(packPhase5On.fullText, /FINAL_CLEAN_NO_SUB\.mp4/);
  assert.match(packPhase5On.fullText, /FINAL_SUBTITLES\.srt/);
  assert.match(packPhase5On.fullText, /Edit Report/);
  assert.match(packPhase5On.fullText, /Graceful Fallback/);
  assert.match(packPhase5On.fullText, /30fps CFR/);
  assert.match(packPhase5On.fullText, /15–25ms/);
  assert.match(packPhase5On.fullText, /NEVER use `acrossfade`/);
  assert.match(packPhase5On.fullText, /DejaVu Sans/);
  assert.match(packPhase5On.fullText, /SỬA FINAL/);
  assert.match(packPhase5On.fullText, /PHASE 1 -> PHASE 5/);
  assert.ok(packPhase5On.part5PostProductionSpec, 'Expected part5PostProductionSpec to be populated');
  assert.ok(
    packPhase5On.fullText.endsWith(packPhase5On.part5PostProductionSpec),
    'Expected fullText to end cleanly with exact part5PostProductionSpec'
  );
  assert.match(packPhase5On.part5PostProductionSpec, /Piano trầm căng thẳng · 78 BPM/);
  assert.match(packPhase5On.part5PostProductionSpec, /Cắt đúng đỉnh hất nước 1A -> 2A\./);
  assert.match(packPhase5On.part5PostProductionSpec, /1A: "Cô còn dám cãi à\?"/);
  assert.match(packPhase5On.part5PostProductionSpec, /2A: "Con không làm sai điều gì cả\."/);
  assert.doesNotMatch(packPhase5On.part5PostProductionSpec, /\bCOVER\s*\|/);

  // 2. agent_workflow + has 6b + omitted includeMusePhase5PostSpec (default false) -> 100% backward compatible v2.1
  const packDefault = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Tập 1: Bát nước lạnh trong phòng khách',
    frames: syncedWith6b.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow'
  });
  assert.ok(packDefault.fullText.startsWith(`${UNIVERSAL_MUSE_WORKFLOW_V2}\n\n`));
  assert.equal(packDefault.part5PostProductionSpec, undefined);
  assert.match(packDefault.fullText, /PHASE 1 -> PHASE 4/);
  assert.doesNotMatch(packDefault.fullText, /PHASE 5|PHẦN 5: POST-PRODUCTION SPEC/);

  // 3. agent_workflow + has 6b + includeMusePhase5PostSpec: false -> stops cleanly at GATE 4
  const packExplicitOff = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Tập 1: Bát nước lạnh trong phòng khách',
    frames: syncedWith6b.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    includeMusePhase5PostSpec: false
  });
  assert.ok(packExplicitOff.fullText.startsWith(`${UNIVERSAL_MUSE_WORKFLOW_V2}\n\n`));
  assert.equal(packExplicitOff.part5PostProductionSpec, undefined);
  assert.doesNotMatch(packExplicitOff.fullText, /PHASE 5|PHẦN 5: POST-PRODUCTION SPEC/);

  // 4. agent_workflow + NO 6b clips + includeMusePhase5PostSpec: true -> auto-disables PHASE 5 & never emits empty PHẦN 5
  const packNo6b = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Tập 1: Bát nước lạnh trong phòng khách',
    frames: syncedImageOnly.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    includeMusePhase5PostSpec: true
  });
  assert.ok(packNo6b.fullText.startsWith(`${UNIVERSAL_MUSE_WORKFLOW_V2}\n\n`));
  assert.equal(packNo6b.part5PostProductionSpec, undefined);
  assert.doesNotMatch(packNo6b.fullText, /PHASE 5|PHẦN 5: POST-PRODUCTION SPEC/);

  // 5. single_shot + has 6b + includeMusePhase5PostSpec: true -> NEVER inserts PHASE 5 or PHẦN 5
  const packSingleShot = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Tập 1: Bát nước lạnh trong phòng khách',
    frames: syncedWith6b.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'single_shot',
    includeMusePhase5PostSpec: true
  });
  assert.equal(packSingleShot.part5PostProductionSpec, undefined);
  assert.doesNotMatch(packSingleShot.fullText, /UNIVERSAL MUSE AI WORKFLOW|PHASE 5|PHẦN 5: POST-PRODUCTION SPEC/);
});

test('buildMultiPlatformExternalRenderPack forwards targetDurationPolicy into Muse Part 5 and stays identical when auto/omitted', () => {
  const imgJson = JSON.stringify({
    core: {
      scene_bible: [
        { id: 'LOC_01', name_vi: 'Phòng khách', setting_dna_en: 'Quiet indoor living room.' }
      ]
    },
    platform: {
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          prompt_en: 'Medium close-up of CHAR_01 speaking calmly.'
        }
      ]
    }
  });
  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          duration_sec: 5,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          spoken_line_vi: 'Chuyện này dừng lại ở đây thôi.',
          delivery_tone_en: 'calm resolute tone',
          motion_prompt_en: 'CHAR_01 speaks calmly.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  const chars = [
    makeChar({ id: 'c1', code: 'CHAR_01', name: 'Mẹ chồng', voiceAccentEn: 'Northern Vietnamese accent' })
  ];
  const sceneBible = synced.imageStatus.ok ? synced.imageStatus.sceneBible : [];

  const commonParams = {
    topicTitle: 'Tập test thời lượng',
    hookTitle: 'Chuyện này dừng lại ở đây',
    frames: synced.frames,
    characters: chars,
    sceneBible,
    aspectRatio: '9:16' as const,
    format: 'muse_ai' as const,
    museExportMode: 'agent_workflow' as const,
    includeMusePhase5PostSpec: true
  };

  const packOmitted = buildMultiPlatformExternalRenderPack(commonParams);
  const packAuto = buildMultiPlatformExternalRenderPack({
    ...commonParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({})
  });
  assert.equal(packAuto.fullText, packOmitted.fullText);
  assert.doesNotMatch(packOmitted.fullText, /Target post-trim:/);

  const packFast = buildMultiPlatformExternalRenderPack({
    ...commonParams,
    targetDurationPolicy: resolveEffectiveVideoDurationPolicy({ channelPreset: 'fast_25_40' })
  });
  assert.ok(packFast.part5PostProductionSpec);
  assert.match(packFast.part5PostProductionSpec, /Target post-trim: 25–40s/);
  assert.match(packFast.fullText, /Target post-trim: 25–40s/);
});

test('Prompt Builder & Sanitizer v2.2: transliterates accented names, preserves ellipsis in dialogue, resolves drift vs tripod, cleans PHẦN 1/2/3, optimizes 3 Muse audio modes, and auto-syncs PHẦN 5 target duration', () => {
  const chars: ChannelCharacter[] = [
    makeChar({
      id: 'c6',
      code: 'CHAR_06',
      name: 'Bà Hạnh (Mẹ chồng)',
      roleVi: 'Mẹ chồng nghiêm khắc',
      visualDnaVi: 'Phụ nữ 60 tuổi, tóc búi thấp bạc hoa râm, áo bà ba lụa đỏ thẫm',
      visualDnaEn:
        '60-year-old Vietnamese woman, neat low grey-streaked bun, sharp brow lines',
      defaultOutfitEn:
        'crimson silk ao ba ba blouse, dark charcoal trousers, black flat loafers',
      signaturePropsEn: 'thin gold glasses, brown leather shoulder bag, black leather belt',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      voiceStyleVi: 'Giọng trầm đanh nghiêm khắc'
    }),
    makeChar({
      id: 'c3',
      code: 'CHAR_03',
      name: 'Đức Anh',
      roleVi: 'Con trai',
      visualDnaVi: 'Nam 30 tuổi, tóc ngắn gọn gàng',
      visualDnaEn: '30-year-old Vietnamese man, short black hair, tired warm eyes',
      defaultOutfitEn: 'light grey linen shirt, dark navy pants',
      voiceAccentVi: 'Giọng miền Bắc',
      voiceAccentEn: 'Northern Vietnamese accent',
      voiceStyleVi: 'Giọng điềm tĩnh'
    })
  ];

  const imgJson = JSON.stringify({
    core: {
      visual_style_guide:
        '50mm and 85mm portrait lens, balanced headroom for 1 to 3 characters, natural pores, focus on eyes, silk blouse attire, framed family portrait on wall, warm tungsten dining room light',
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Phòng khách cũ',
          setting_dna_en:
            'Traditional Northern Vietnamese living room with dark mahogany altar cabinet and worn wooden tea table',
          lighting_time_en: 'Dim tungsten evening pendant light',
          key_props_en:
            'ceramic teapot, cracked teacup (Scene 2), spilled medicine bag (Scene 3), brass tray',
          color_palette_en:
            'warm mahogany brown, aged plaster cream, contrasted against crimson red and white cotton cloth'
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
          location_id: 'LOC_01',
          characters_present: ['CHAR_06'],
          spatial_blocking: 'Bà Hạnh (CHAR_06) centered solo beside wooden table',
          base_prompt_en: 'Medium close-up of Bà Hạnh seated alone beside the wooden tea table.'
        },
        {
          scene: 2,
          shot_code: '2A',
          is_scene_anchor: true,
          location_id: 'LOC_01',
          characters_present: ['CHAR_06', 'CHAR_03'],
          spatial_blocking: 'Bà Hạnh left, Đức Anh right facing each other',
          base_prompt_en: 'Two-shot of Bà Hạnh and Đức Anh facing each other in living room.'
        },
        {
          scene: 3,
          shot_code: '3A',
          is_scene_anchor: true,
          location_id: 'LOC_01',
          characters_present: ['CHAR_06'],
          spatial_blocking: 'Bà Hạnh centered alone looking at cabinet',
          base_prompt_en: 'Medium close-up of Bà Hạnh looking silently toward the mahogany cabinet.'
        }
      ]
    }
  });

  // Shot 1A: 9s + >22 words + "..." ellipsis + "while speaking" + "sideways camera drift"
  // Shot 2A: 5s clip with ~7s voiceover (for PHẦN 5 expansion check)
  // Shot 3A: silent shot
  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_06'],
          duration_sec: 9,
          camera_movement: 'sideways camera drift',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_06',
          spoken_line_vi:
            'Mẹ... mẹ không ngờ suốt bao nhiêu năm qua con lại giấu giếm chuyện lớn đến như vậy với cả gia đình này...',
          delivery_tone_en: 'Northern Vietnamese accent, stern trembling low voice',
          motion_prompt_en:
            'Slow sideways camera drift as Bà Hạnh firmly grips the wooden armrest while speaking sharply.'
        },
        {
          scene: 2,
          shot_code: '2A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_06', 'CHAR_03'],
          duration_sec: 5,
          camera_movement: 'static tripod',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_03',
          spoken_line_vi:
            'Mẹ ơi, con xin mẹ hãy bình tĩnh nghe con giải thích hết mọi chuyện từ đầu đến cuối đã ạ.',
          delivery_tone_en: 'steady pleading tone',
          motion_prompt_en:
            'Đức Anh steps closer and pleads gently while Bà Hạnh argues back sharply.'
        },
        {
          scene: 3,
          shot_code: '3A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_06'],
          duration_sec: 4,
          camera_movement: 'static tripod',
          speech_mode: 'silent',
          motion_prompt_en: 'Bà Hạnh exhales slowly in silence.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  assert.equal(synced.frames.length, 3);

  const styleLock = {
    enabled: true,
    styleNameVi: 'Drama gia đình',
    visualStyleEn:
      'Naturalistic Vietnamese family drama, natural skin pores, focus on eyes, silk blouse attire, framed family portrait on wall',
    cameraLensEn: '50mm and 85mm portrait lens, balanced headroom for 1 to 3 characters',
    lightingColorGradeEn: 'warm tungsten tones, natural window light, subtle film grain',
    negativeStyleEn: 'no neon, no harsh saturation',
    updatedAt: '2026-06-01T00:00:00.000Z'
  };

  // 1) Muse AI · Native Audio (veo3_native_lipsync)
  const nativePack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Bà Hạnh đối chất',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    includeMusePhase5PostSpec: true
  });

  // Item 1: Name transliteration in blocking & motion + ellipsis preserved inside Vietnamese dialogue
  assert.match(nativePack.shots[0].imagePromptEn, /Ba Hanh \(CHAR_06\) centered solo/);
  assert.doesNotMatch(nativePack.shots[0].imagePromptEn, /^\(CHAR_06\)/m);
  assert.match(nativePack.shots[0].motionPromptEn, /as Ba Hanh firmly grips/);
  assert.match(nativePack.shots[0].motionPromptEn, /"Mẹ\.\.\. mẹ không ngờ/);
  assert.match(nativePack.shots[0].motionPromptEn, /gia đình này\.\.\."/);

  // Item 2: "sideways camera drift" does NOT append "Locked tripod camera..."
  assert.doesNotMatch(nativePack.shots[0].motionPromptEn, /Locked tripod camera/i);
  assert.match(nativePack.shots[0].motionPromptEn, /Start from the exact Start Frame framing/);

  // Item 3: PHẦN 1 CD strips trousers/loafers/shoulder bag/belt; PHẦN 2 strips (Scene 2)/(Scene 3), wardrobe palette & style_lock_environment_only; PHẦN 3 omits Avoid:
  const char6Part1 = nativePack.characters.find((c) => c.code === 'CHAR_06')!;
  assert.match(char6Part1.portraitPromptEn, /crimson silk ao ba ba blouse/i);
  assert.doesNotMatch(char6Part1.portraitPromptEn, /\btrousers\b|\bloafers\b|\bshoulder bag\b|\bbelt\b/i);
  assert.match(char6Part1.bodyPromptEn, /dark charcoal trousers/i);

  const loc1Prompt = nativePack.locations[0].emptyPlatePromptEn;
  assert.doesNotMatch(loc1Prompt, /cracked teacup|spilled medicine|\(Scene 2\)|\(Scene 3\)/i);
  assert.doesNotMatch(loc1Prompt, /contrasted against crimson red/i);
  assert.doesNotMatch(loc1Prompt, /1 to 3 characters|natural pores|focus on eyes|blouse|attire/i);
  assert.match(loc1Prompt, /50mm and 85mm portrait lens/);
  assert.match(loc1Prompt, /framed family portrait on wall/);

  assert.doesNotMatch(nativePack.sectionTexts.part3StyleLock, /\bAvoid:|Zero text|\bno text\b/i);

  // Item 4 (Native Audio): Voice DNA injected WITHOUT repeating Northern Vietnamese accent, + non-blocking >8s/>22w note
  assert.match(
    nativePack.shots[0].motionPromptEn,
    /Voice DNA \(CHAR_06: 60-year-old woman, low-pitched firm stern voice\)\./
  );
  const northernMatches = nativePack.shots[0].motionPromptEn.match(/Northern Vietnamese accent/gi) || [];
  assert.equal(northernMatches.length, 1);
  assert.ok(
    (nativePack.museSanitizationNotesVi || []).some((n) => /1A/.test(n) && /9s|từ thoại/i.test(n)),
    'Expected non-blocking Native Audio warning for >8s / >22 words clip 1A'
  );
  assert.match(
    nativePack.shots[0].motionPromptEn,
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./
  );
  assert.match(
    nativePack.shots[1].motionPromptEn,
    /Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly\./
  );

  // Item 5 (Native Audio): PHẦN 5 keeps original durationSec (5s for 2A)
  assert.match(nativePack.part5PostProductionSpec || '', /2A \| target 5s/);

  // 2) Muse AI · External Lip-Sync (external_dubbing)
  const extPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Bà Hạnh đối chất',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'external_dubbing',
    includeMusePhase5PostSpec: true
  });

  assert.doesNotMatch(extPack.shots[0].motionPromptEn, /\bclean dialogue\b/i);
  assert.doesNotMatch(extPack.shots[0].motionPromptEn, /\bwhile speaking\b/i);
  assert.match(extPack.shots[0].motionPromptEn, /focused non-verbal intensity/);
  assert.match(extPack.shots[0].motionPromptEn, /relaxed neutral lips ready for external lip-sync/);
  assert.doesNotMatch(extPack.shots[1].motionPromptEn, /\bpleads\b|\bargues back\b/i);
  assert.match(extPack.shots[0].motionPromptEn, /no dialogue audio/i);
  assert.doesNotMatch(extPack.shots[2].motionPromptEn, /off-camera narration|external voiceover/i);
  // Item 5: 2A (5s clip, 19-word speech > 5s) expands target in PHẦN 5
  assert.match(extPack.part5PostProductionSpec || '', /2A \| target [6-9]s/);
  assert.match(extPack.part5PostProductionSpec || '', /hold\/freeze tail to fit ~[\d.]+s voiceover; clip gen 5s/);

  // 3) Muse AI · Silent Render (silent_render)
  const silentPack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Bà Hạnh đối chất',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'silent_render',
    includeMusePhase5PostSpec: true
  });

  assert.doesNotMatch(silentPack.shots[0].motionPromptEn, /\bwhile speaking\b/i);
  assert.doesNotMatch(silentPack.shots[1].motionPromptEn, /\bpleads\b|\bargues back\b/i);
  assert.ok(
    (silentPack.museSanitizationNotesVi || []).some((n) => /Silent Render/i.test(n) && /B-roll|voiceover/i.test(n))
  );
  assert.match(silentPack.part5PostProductionSpec || '', /2A \| target [6-9]s/);
});

test('Muse AI Exporter 6 fixes: retains 1A bowl-push action, avoids truncated tones & bad regexes, binds upper_outfit, adds porch ambiance, cleans Style Lock/commas, and tags [STATE_ANCHOR]', () => {
  const chars: ChannelCharacter[] = [
    makeChar({
      id: 'c15',
      code: 'CHAR_15',
      name: 'Mai',
      roleVi: 'Vợ',
      visualDnaVi: 'Phụ nữ Việt 32 tuổi, tóc đen buộc thấp',
      visualDnaEn: '32-year-old Vietnamese woman, low tied black hair, weathered humble features.',
      defaultOutfitEn: 'worn dusty-pink puff-sleeve blouse, gray fabric trousers, beige strapped sandals',
      voiceAccentEn: 'Northern Vietnamese accent'
    }),
    makeChar({
      id: 'c16',
      code: 'CHAR_16',
      name: 'Phong',
      roleVi: 'Chồng',
      visualDnaVi: 'Đàn ông Việt 35 tuổi',
      visualDnaEn: '35-year-old Vietnamese man, short black hair.',
      defaultOutfitEn: 'white sleeveless tank top, dark shorts',
      voiceAccentEn: 'Northern Vietnamese accent'
    }),
    makeChar({
      id: 'c17',
      code: 'CHAR_17',
      name: 'Tuấn',
      roleVi: 'Em trai chồng',
      visualDnaVi: 'Đàn ông Việt 28 tuổi',
      visualDnaEn: '28-year-old Vietnamese man, short dark hair.',
      defaultOutfitEn: 'loose navy-blue t-shirt, dark jeans',
      voiceAccentEn: 'Northern Vietnamese accent'
    })
  ];

  const imgJson = JSON.stringify({
    core: {
      scene_bible: [
        {
          id: 'LOC_04',
          name_vi: 'Phòng ăn',
          setting_dna_en: 'Contemporary Vietnamese dining room featuring white marble dining table with gray veins and gold-bronze legs.',
          lighting_time_en: 'Soft diffused natural window daylight balanced with warm practical household interior lighting.'
        },
        {
          id: 'LOC_05',
          name_vi: 'Hiên trước cửa chính',
          setting_dna_en: 'Semi-outdoor front porch under eaves outside the main doorway, ceramic tiled floors,, practical warm sconce.',
          lighting_time_en: 'Soft natural outdoor daylight and gentle shade under porch eaves.'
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
          location_id: 'LOC_04',
          characters_present: ['CHAR_16', 'CHAR_15', 'CHAR_17'],
          spatial_blocking: 'CHAR_16 behind table, CHAR_15 frame left, CHAR_17 frame right',
          base_prompt_en:
            'Photorealistic contemporary Vietnamese family TV drama, natural candid skin texture, warm interior shadows, balanced headroom and clear lower frame for 1 to 3 characters, tense dining scene with CHAR_15 setting her bowl down and CHAR_16 pushing it back.'
        },
        {
          scene: 1,
          shot_code: '1C',
          location_id: 'LOC_04',
          characters_present: ['CHAR_17', 'CHAR_16'],
          spatial_blocking: 'CHAR_17 frame left, CHAR_16 frame right',
          base_prompt_en: 'Medium two-shot of CHAR_17 and CHAR_16 at the dining table.'
        },
        {
          scene: 2,
          shot_code: '2G',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16'],
          spatial_blocking: 'CHAR_16 center standing abruptly',
          base_prompt_en: 'CHAR_16 đứng bật dậy đập tay xuống bàn.'
        },
        {
          scene: 2,
          shot_code: '2I',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15', 'CHAR_16'],
          spatial_blocking: 'CHAR_15 left, CHAR_16 right',
          base_prompt_en: 'Medium shot of CHAR_15 reacting across the table.'
        },
        {
          scene: 3,
          shot_code: '3B',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15', 'CHAR_16'],
          spatial_blocking: 'CHAR_15 left, CHAR_16 right',
          base_prompt_en: 'CHAR_15 speaks calmly across the dining table.'
        },
        {
          scene: 3,
          shot_code: '3F',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15'],
          spatial_blocking: 'CHAR_15 wearing shoulder bag near doorway',
          base_prompt_en: 'CHAR_15 đeo túi xách chuẩn bị rời nhà.'
        },
        {
          scene: 5,
          shot_code: '5A',
          location_id: 'LOC_05',
          characters_present: ['CHAR_15'],
          spatial_blocking: 'CHAR_15 standing on porch',
          base_prompt_en:
            'Photorealistic contemporary Vietnamese family TV drama, warm colors, balanced headroom and clear lower frame for 1 to 3 characters, CHAR_15 stands on front porch with ceramic tiled floors,, practical shade.'
        }
      ]
    }
  });

  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16', 'CHAR_15', 'CHAR_17'],
          duration_sec: 5,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_16',
          spoken_line_vi: 'Ai cho cô ngồi chung mâm với đàn ông trong nhà?',
          delivery_tone_en: 'acting entitled as the eldest brother',
          motion_prompt_en:
            'The dining room features a white marble dining table with gray veins and gold-bronze legs under warm household practical lighting beside tiled floors and quiet background shelves. CHAR_15 sets her bowl down gently. CHAR_16 reaches out and forcefully pushes the bowl back towards her while speaking naturally.'
        },
        {
          scene: 1,
          shot_code: '1C',
          location_id: 'LOC_04',
          characters_present: ['CHAR_17', 'CHAR_16'],
          duration_sec: 4,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_17',
          spoken_line_vi: 'Chị cứ ngồi tạm đây đi.',
          delivery_tone_en: 'hesitant, trying to go along with the crowd, to please his brother',
          motion_prompt_en: 'CHAR_17 looks nervous trying to go along with the crowd.'
        },
        {
          scene: 2,
          shot_code: '2G',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16'],
          duration_sec: 2,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_16',
          spoken_line_vi: 'Cô cút ngay cho tôi!',
          delivery_tone_en: 'shouting angrily, hot-tempered loud tone',
          motion_prompt_en: 'CHAR_16 stands up abruptly and slams his hand down on the table while speaking naturally.'
        },
        {
          scene: 2,
          shot_code: '2I',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15', 'CHAR_16'],
          duration_sec: 4,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_16',
          spoken_line_vi: 'Đừng có cãi nữa!',
          delivery_tone_en: 'siding with his older brother',
          motion_prompt_en: 'CHAR_16 leans forward speaking in a harsh confrontational tone.'
        },
        {
          scene: 3,
          shot_code: '3B',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15', 'CHAR_16'],
          duration_sec: 4,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_15',
          spoken_line_vi: 'Anh nghĩ anh lo nổi cả nhà này sao?',
          delivery_tone_en: 'striking directly at pride',
          motion_prompt_en: 'CHAR_15 holds steady eye contact across the table with calm posture.'
        },
        {
          scene: 3,
          shot_code: '3F',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15'],
          duration_sec: 4,
          speech_mode: 'silent',
          motion_prompt_en: 'CHAR_15 picks up her bag and walks steadily toward the front door.'
        },
        {
          scene: 5,
          shot_code: '5A',
          location_id: 'LOC_05',
          characters_present: ['CHAR_15'],
          duration_sec: 4,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_15',
          spoken_line_vi: 'Tôi đi đây.',
          delivery_tone_en: 'calm resolute tone',
          motion_prompt_en: 'CHAR_15 pauses briefly under the porch eaves before stepping away.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  const styleLock = {
    enabled: true,
    styleNameVi: 'Drama gia đình Việt',
    visualStyleEn: 'Photorealistic contemporary Vietnamese family TV drama',
    cameraLensEn: '50mm natural lens',
    lightingColorGradeEn: 'Natural warm grade',
    negativeStyleEn: '',
    updatedAt: '2026-06-01T00:00:00.000Z'
  };

  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    styleLock,
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    includeMusePhase5PostSpec: true
  });

  const byCode = new Map(pack.shots.map((s) => [s.shotCode, s]));

  // 1a. 1A Motion retains real bowl-push action instead of truncating to dining table setup
  const m1A = byCode.get('1A')!.motionPromptEn;
  assert.match(m1A, /CHAR_15 sets her bowl down/i);
  assert.match(m1A, /CHAR_16 reaches out and forcefully pushes the bowl back towards her/i);

  // 1b. No mid-phrase truncated tones on 1A, 1C, 2I, 3B
  const m1C = byCode.get('1C')!.motionPromptEn;
  const m2G = byCode.get('2G')!.motionPromptEn;
  const m2I = byCode.get('2I')!.motionPromptEn;
  const m3B = byCode.get('3B')!.motionPromptEn;
  assert.match(m1A, /acting entitled as the eldest brother/i);
  assert.match(m1C, /trying to go along with the crowd/i);
  assert.doesNotMatch(m1C, /go along with the crowd,\s*to\)/i);
  assert.match(m2I, /siding with his older brother/i);
  assert.match(m3B, /striking directly at pride/i);

  // 1c. Bad regex fixes + no restrained expression on explosive shot 2G
  assert.doesNotMatch(m1C, /go along and/i);
  assert.doesNotMatch(m2I, /reacting intently in a harsh/i);
  assert.doesNotMatch(m2G, /restrained expression/i);

  // 2. upper_outfit binding on multi-char shots (no nested parens) + porch audio guard on 5A
  assert.match(m1A, /CHAR_16 \(in white tank top\)/i);
  assert.match(m1A, /Others \(CHAR_15 in dusty-pink blouse, CHAR_17 in navy-blue t-shirt\) keep mouths closed\./i);
  const m5A = byCode.get('5A')!.motionPromptEn;
  assert.match(
    m5A,
    /Clean natural outdoor porch ambiance only, crisp dialogue, no loud traffic, no birdsong, no background music\./
  );

  // 3. No repeated TV drama style in SCENE & ACTION when INHERITED LOCKS present, and no double comma `,,`
  const img5A = byCode.get('5A')!.imagePromptEn;
  assert.doesNotMatch(img5A, /,,/);
  assert.doesNotMatch(img5A, /balanced headroom and clear lower frame for 1 to 3 characters/i);

  // 4. PHẦN 5 fixes: HOOK TITLE, 3B not physical impact SFX, 2G min 3s floor, 1A action_tail
  const part5 = pack.part5PostProductionSpec || '';
  assert.match(part5, /HOOK TITLE \(0\.0s–3\.0s\): "Chồng không cho vợ ngồi chung mâm"/);
  assert.match(part5, /1A \| target 5s \| action_tail \| next: Cut on Action \+ SFX \(physical impact \/ prop sound\)/);
  assert.match(part5, /2G \| target 3s \| action_tail \| next: Cut on Action \+ SFX \(physical impact \/ prop sound\)/);
  assert.match(part5, /3B \| target 4s \| tight_dialogue \| next: clean cut/);
  assert.doesNotMatch(part5, /3B \|.*(?:action_tail|physical impact)/);

  // 5. [STATE_ANCHOR] auto-tagging on 2G and 3F in PHẦN 4 headers
  assert.match(pack.sectionTexts.part4Shots, /\(2G\)[^\n]*\[STATE_ANCHOR\]/);
  assert.match(pack.sectionTexts.part4Shots, /\(3F\)[^\n]*\[STATE_ANCHOR\]/);
  assert.doesNotMatch(pack.sectionTexts.part4Shots, /\(3B\)[^\n]*\[STATE_ANCHOR\]/);
});

test('Muse AI 4 final polish items: keeps camera prefix + climax action (1A/4C), upgrades 6-word hookTitle, strips inline 3B tone & matches slammed 2G >= 3s, tags [STATE_ANCHOR] on 3F without repeating on 4C', () => {
  const chars: ChannelCharacter[] = [
    makeChar({
      id: 'c15',
      code: 'CHAR_15',
      name: 'Mai',
      roleVi: 'Vợ',
      visualDnaEn: '32yo Vietnamese woman, low tied black hair.',
      defaultOutfitEn: 'dusty-pink puff-sleeve blouse, gray trousers',
      voiceAccentEn: 'Northern Vietnamese accent'
    }),
    makeChar({
      id: 'c16',
      code: 'CHAR_16',
      name: 'Phong',
      roleVi: 'Chồng',
      visualDnaEn: '35yo Vietnamese man, short black hair.',
      defaultOutfitEn: 'white tank top, dark shorts',
      voiceAccentEn: 'Northern Vietnamese accent'
    }),
    makeChar({
      id: 'c17',
      code: 'CHAR_17',
      name: 'Tuấn',
      roleVi: 'Em trai chồng',
      visualDnaEn: '28yo Vietnamese man, short dark hair.',
      defaultOutfitEn: 'navy-blue t-shirt, dark jeans',
      voiceAccentEn: 'Northern Vietnamese accent'
    })
  ];

  const imgJson = JSON.stringify({
    core: {
      scene_bible: [
        {
          id: 'LOC_04',
          name_vi: 'Phòng ăn',
          setting_dna_en: 'Contemporary Vietnamese dining room with white marble dining table.',
          lighting_time_en: 'Soft diffused daylight.'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      scene_images: [
        { scene: 1, shot_code: '1A', is_scene_anchor: true, location_id: 'LOC_04', characters_present: ['CHAR_16', 'CHAR_15', 'CHAR_17'], base_prompt_en: 'Family dining tension.' },
        { scene: 2, shot_code: '2G', location_id: 'LOC_04', characters_present: ['CHAR_16'], base_prompt_en: 'CHAR_16 slammed his hand on the table and jumped up.' },
        { scene: 3, shot_code: '3B', location_id: 'LOC_04', characters_present: ['CHAR_15', 'CHAR_16'], base_prompt_en: 'CHAR_15 speaks calmly across the dining table.' },
        { scene: 3, shot_code: '3F', location_id: 'LOC_04', characters_present: ['CHAR_15'], base_prompt_en: 'CHAR_15 reaching for her shoulder bag on the wooden cabinet.' },
        { scene: 4, shot_code: '4C', location_id: 'LOC_04', characters_present: ['CHAR_16', 'CHAR_17'], base_prompt_en: 'CHAR_16 stood motionless by the dining table while CHAR_17 sat silently.' }
      ]
    }
  });

  const vidJson = JSON.stringify({
    platform: {
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16', 'CHAR_15', 'CHAR_17'],
          duration_sec: 5,
          camera_movement: 'Slow gentle push-in',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_16',
          spoken_line_vi: 'Ai cho cô ngồi chung mâm?',
          delivery_tone_en: 'stern entitled tone',
          motion_prompt_en:
            'Slow gentle push-in on CHAR_16 speaking naturally (stern, Northern Vietnamese accent). CHAR_16 sits behind the marble dining table near the tiled floors under warm practical lighting facing the room. CHAR_17 sits quietly to the right beside the ceramic bowl on frame right. As CHAR_15 sets her bowl down and pulls up a chair to sit, CHAR_16 reaches out and forcefully pushes the bowl back towards her.'
        },
        {
          scene: 2,
          shot_code: '2G',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16'],
          duration_sec: 2,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_16',
          spoken_line_vi: 'Cô im ngay!',
          delivery_tone_en: 'furious shouting',
          motion_prompt_en: 'CHAR_16 slammed his hand on the table and jumped up speaking naturally (furious, Northern Vietnamese accent).'
        },
        {
          scene: 3,
          shot_code: '3B',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15', 'CHAR_16'],
          duration_sec: 4,
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_15',
          spoken_line_vi: 'Anh lo nổi cả nhà này sao?',
          delivery_tone_en: 'striking directly at pride',
          motion_prompt_en: 'CHAR_15 holds steady eye contact speaking naturally (striking directly at pride, đánh thẳng vào sĩ diện, Northern Vietnamese accent).'
        },
        {
          scene: 3,
          shot_code: '3F',
          location_id: 'LOC_04',
          characters_present: ['CHAR_15'],
          duration_sec: 4,
          speech_mode: 'silent',
          motion_prompt_en: 'CHAR_15 is reaching for her shoulder bag on the wooden cabinet, với tay lấy chiếc túi, and gently pushed the chair back (đẩy nhẹ).'
        },
        {
          scene: 4,
          shot_code: '4C',
          location_id: 'LOC_04',
          characters_present: ['CHAR_16', 'CHAR_17'],
          duration_sec: 4,
          speech_mode: 'silent',
          motion_prompt_en:
            'The dining room features a white marble dining table with gray veins and gold-bronze legs beside tiled floors and warm practical lighting from the wall sconce overhead. CHAR_15 slung her bag over her shoulder, opened the left front door, and stepped outside, the door closing behind her. In the living room, CHAR_16 stood motionless by the dining table, while CHAR_17 sat silently beside the cold meal.'
        }
      ]
    }
  });

  const synced = syncImageAndVideoStoryboards(imgJson, vidJson);
  const pack = buildMultiPlatformExternalRenderPack({
    topicTitle: 'Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà và cái kết',
    // Simulate legacy saved 6-word truncated cover overlay_text_vi
    hookTitle: 'Chồng không cho vợ ngồi chung',
    frames: synced.frames,
    characters: chars,
    sceneBible: synced.imageStatus.ok ? synced.imageStatus.sceneBible : [],
    aspectRatio: '9:16',
    format: 'muse_ai',
    museExportMode: 'agent_workflow',
    motionAudioMode: 'veo3_native_lipsync',
    includeMusePhase5PostSpec: true
  });

  const byCode = new Map(pack.shots.map((s) => [s.shotCode, s]));

  // 1. 1A keeps camera push-in prefix AND climax bowl-push; 4C keeps stood motionless & sat silently
  assert.match(byCode.get('1A')!.motionPromptEn, /Slow gentle push-in on CHAR_16/i);
  assert.match(byCode.get('1A')!.motionPromptEn, /pushes the bowl back towards her/i);
  assert.match(byCode.get('4C')!.motionPromptEn, /CHAR_15 slung her bag over her shoulder, opened the left front door, and stepped outside, the door closing behind her/i);
  assert.match(byCode.get('4C')!.motionPromptEn, /CHAR_16 stood motionless by the dining table, while CHAR_17 sat silently beside the cold meal/i);
  assert.doesNotMatch(byCode.get('4C')!.motionPromptEn, /white marble dining table/i);

  // 2. HOOK TITLE upgrades truncated 6-word prefix to preserve "ngồi chung mâm"
  const part5 = pack.part5PostProductionSpec || '';
  assert.match(part5, /HOOK TITLE \(0\.0s–3\.0s\): "Chồng không cho vợ ngồi chung mâm"/);

  // 3. 3B inline tone & 3F gently pushed/đẩy nhẹ do NOT trigger action_tail/SFX; 2G "slammed" triggers action_tail + target 3s
  assert.match(part5, /2G \| target 3s \| action_tail \| next: Cut on Action \+ SFX \(physical impact \/ prop sound\)/);
  assert.match(part5, /3B \| target 4s \| tight_dialogue \| next: clean cut/);
  assert.match(part5, /3F \| target 4s \| emotional_hold \| next: clean cut/);
  assert.doesNotMatch(part5, /3F \|.*(?:action_tail|physical impact)/);

  // 4. [STATE_ANCHOR] appears on 2G and 3F, NOT on 4C
  assert.match(pack.sectionTexts.part4Shots, /\(2G\)[^\n]*\[STATE_ANCHOR\]/);
  assert.match(pack.sectionTexts.part4Shots, /\(3F\)[^\n]*\[STATE_ANCHOR\]/);
  assert.doesNotMatch(pack.sectionTexts.part4Shots, /\(4C\)[^\n]*\[STATE_ANCHOR\]/);
});

