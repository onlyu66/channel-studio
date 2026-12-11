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
  resolveFramingHintForCharacterCount,
  stripInteractiveHandheldPropsFromFixedSet
} from './characterContinuity';
import {
  buildMultiPlatformExternalRenderPack,
  buildSyncedMotionPromptEn,
  validateImageVideoPackAlignment
} from './sceneConsistencyEngine';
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
  // Silent Render motion prompt is concise (under 70 words) and includes quiet room ambience
  const wordCount = shot1A.motionPromptEn.trim().split(/\s+/).length;
  assert.ok(wordCount >= 18 && wordCount <= 70, `Expected 18-70 words for Muse Motion, got ${wordCount}: ${shot1A.motionPromptEn}`);
  assert.match(shot1A.motionPromptEn, /natural quiet room ambience only, no dialogue/i);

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
