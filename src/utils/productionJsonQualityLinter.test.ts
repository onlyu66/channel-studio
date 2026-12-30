import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentResultPayload } from '../types/domain';
import {
  attachQualityAuditMetaToResult,
  autoPatchProductionJson,
  buildImageToVideoHandoffLock,
  buildTargetedSurgicalRepairPrompt,
  extractStyleLockSummaryForRepair,
  lintProductionJson,
  selectSaferRepairResult,
  stripQualityAuditMetaFromResult
} from './productionJsonQualityLinter';
import { resolveEffectiveVideoDurationPolicy } from '../config/durationPresets';

function makeBase6aResult(overrides?: {
  castSheet?: Array<Record<string, unknown>>;
  sceneBible?: Array<Record<string, unknown>>;
  sceneImages?: Array<Record<string, unknown>>;
}): AgentResultPayload {
  return {
    core: {
      visual_style_guide: 'Warm natural 35mm cinema still, single soft tungsten key light.',
      character_consistency_notes: 'Keep CHAR_01 and CHAR_02 faces and outfits locked.',
      cast_sheet: overrides?.castSheet ?? [
        {
          code: 'CHAR_01',
          name: 'Lan',
          role_vi: 'Con dâu (nữ 28 tuổi)',
          visual_dna_vi: 'Nữ 28 tuổi, tóc buộc gọn',
          visual_dna_en: '28-year-old Vietnamese woman, tied dark hair',
          default_outfit_en: 'cream cotton blouse and dark trousers',
          signature_props_en: ''
        },
        {
          code: 'CHAR_02',
          name: 'Minh',
          role_vi: 'Chồng (nam 32 tuổi)',
          visual_dna_vi: 'Nam 32 tuổi, tóc ngắn',
          visual_dna_en: '32-year-old Vietnamese man, short dark hair',
          default_outfit_en: 'navy polo shirt and charcoal pants',
          signature_props_en: ''
        }
      ],
      scene_bible: overrides?.sceneBible ?? [
        {
          id: 'LOC_01',
          name_vi: 'Phòng khách',
          setting_dna_en: 'modest Vietnamese apartment living room with wooden table',
          lighting_time_en: 'warm evening tungsten light',
          key_props_en: 'ceramic teapot, wooden chairs',
          color_palette_en: 'warm oak, cream, muted amber'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        base_prompt_en: 'Medium close-up of CHAR_01 in LOC_01, calm expression, zero text',
        overlay_text_vi: 'Câu chuyện tối nay',
        text_position: 'top_safe',
        composition_notes: 'Clean top space',
        characters_present: ['CHAR_01'],
        location_id: 'LOC_01'
      },
      scene_images: overrides?.sceneImages ?? [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'establishing_wide',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 standing on frame left facing right, CHAR_02 on frame right facing left',
          base_prompt_en:
            'Establishing wide shot in LOC_01. CHAR_01 stands on frame left holding a wooden tray, CHAR_02 stands on frame right looking back, warm light, zero text.',
          overlay_text_vi: 'Cảnh mở đầu',
          text_position: 'bottom_safe',
          visual_goal: 'Thiết lập không gian đối thoại'
        },
        {
          scene: 1,
          shot_code: '1B',
          is_scene_anchor: false,
          camera_angle: 'closeup_reaction',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          spatial_blocking: 'CHAR_02 positioned on frame right facing left',
          base_prompt_en:
            'Medium close-up of CHAR_02 seated on frame right facing left, tense brow, warm light, zero text.',
          overlay_text_vi: 'Phản ứng của Minh',
          text_position: 'bottom_safe',
          visual_goal: 'Ghi lại cảm xúc của Minh'
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };
}

function makeBase6bResult(overrides?: {
  audioDirection?: string;
  voiceover?: Record<string, unknown>;
  sceneClips?: Array<Record<string, unknown>>;
}): AgentResultPayload {
  return {
    core: {
      pacing_plan: 'Nhịp 5–6 giây mỗi cảnh, giữ ánh mắt liền mạch.',
      audio_direction:
        overrides?.audioDirection ??
        'Giọng nữ Lan ấm áp và giọng nam Minh trầm lắng, nhạc nền ducking -18dB.'
    },
    platform: {
      voiceover: {
        voice_preset: 'Kore',
        speaking_style_prompt: 'Giọng nữ tự nhiên và giọng nam trầm ấm, ngắt nghỉ vừa phải.',
        clean_text_vi: 'Anh nghe em nói một câu đã. Em cứ nói đi anh đang nghe.',
        estimated_duration_sec: 11,
        ...(overrides?.voiceover || {})
      },
      background_music: {
        lyria_prompt_en: 'gentle acoustic piano ambient underscore, warm emotional mood, no vocals',
        bpm: 88,
        mood: 'lắng đọng',
        ducking_gain: 0.18
      },
      scene_clips: overrides?.sceneClips ?? [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          duration_sec: 5,
          camera_movement: 'Static locked camera',
          motion_prompt_en:
            'CHAR_01 on frame left shifts weight slightly while speaking calmly toward CHAR_02 on frame right.',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          delivery_tone_en: 'calm and gentle',
          spoken_line_vi: 'Anh nghe em nói một câu đã.',
          on_screen_caption_vi: 'Anh nghe em nói một câu đã.'
        },
        {
          scene: 1,
          shot_code: '1B',
          location_id: 'LOC_01',
          characters_present: ['CHAR_02'],
          duration_sec: 6,
          camera_movement: 'Slow gentle push-in',
          motion_prompt_en:
            'CHAR_02 on frame right nods gently and speaks softly while staying seated with calm eyes.',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_02',
          delivery_tone_en: 'steady and warm',
          spoken_line_vi: 'Em cứ nói đi anh đang nghe.',
          on_screen_caption_vi: 'Em cứ nói đi anh đang nghe.'
        }
      ],
      assembly_notes: 'Ghép 1A -> 1B theo trục thoại.'
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };
}

test('Auto-Patch 0 token (6b): syncs clean_text_vi, estimated_duration_sec, strips leaked boilerplate, cleans garbage none', () => {
  const dirty6b = makeBase6bResult({
    voiceover: {
      clean_text_vi: 'Nội dung cũ bị lệch lời thoại',
      estimated_duration_sec: 99
    },
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static locked camera',
        motion_prompt_en:
          'Hold exact Start Frame shot size, framing, and camera angle. CHAR_01 nods softly and speaks calmly. Others keep mouths closed.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Câu thoại một.',
        on_screen_caption_vi: 'none'
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 4,
        camera_movement: 'Static',
        motion_prompt_en:
          'Start from the exact Start Frame framing and camera position. CHAR_02 exhales quietly.',
        speech_mode: 'silent',
        speaker_code: 'N/A',
        delivery_tone_en: 'none',
        spoken_line_vi: 'none',
        on_screen_caption_vi: 'N/A'
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 6,
        camera_movement: 'Slow push-in',
        motion_prompt_en: 'CHAR_02 looks up slowly and speaks with a steady gaze.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'firm',
        spoken_line_vi: 'Câu thoại hai.',
        on_screen_caption_vi: 'Câu thoại hai.'
      }
    ]
  });

  const res = autoPatchProductionJson('video_gen', dirty6b);
  assert.equal(res.changed, true);

  const platform = res.patchedResult.platform as Record<string, unknown>;
  const vo = platform.voiceover as Record<string, unknown>;
  const clips = platform.scene_clips as Array<Record<string, unknown>>;

  assert.equal(vo.clean_text_vi, 'Câu thoại một. Câu thoại hai.');
  assert.equal(vo.estimated_duration_sec, 15);
  assert.equal(clips[0].motion_prompt_en, 'CHAR_01 nods softly and speaks calmly.');
  assert.equal(clips[1].motion_prompt_en, 'CHAR_02 exhales quietly.');
  assert.equal(clips[0].on_screen_caption_vi, '');
  assert.equal(clips[1].speaker_code, '');
  assert.equal(clips[1].spoken_line_vi, '');
  assert.equal(clips[1].delivery_tone_en, '');
  assert.equal(clips[1].on_screen_caption_vi, '');
  assert.ok(res.autoPatchedNotes.length >= 4);
});

test('Auto-Patch 0 token (6a): cleans garbage none ONLY on safe optional/empty-allowed fields', () => {
  const dirty6a = makeBase6aResult({
    castSheet: [
      {
        code: 'CHAR_01',
        name: 'Lan',
        role_vi: 'Nhân vật chính',
        visual_dna_vi: 'Nữ 28 tuổi',
        visual_dna_en: '28-year-old Vietnamese woman',
        default_outfit_en: 'cream linen shirt',
        signature_props_en: 'none'
      }
    ],
    sceneBible: [
      {
        id: 'LOC_01',
        name_vi: 'Sân nhà',
        setting_dna_en: 'quiet courtyard',
        lighting_time_en: 'soft morning light',
        key_props_en: 'N/A',
        color_palette_en: 'warm gray'
      }
    ],
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'establishing_wide',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        spatial_blocking: 'none',
        outfit_override_en: 'N/A',
        base_prompt_en: 'Wide shot of CHAR_01 in LOC_01, zero text',
        overlay_text_vi: 'none',
        text_position: 'bottom_safe',
        visual_goal: 'Mở đầu'
      }
    ]
  });

  const res = autoPatchProductionJson('image_gen', dirty6a);
  assert.equal(res.changed, true);

  const cast = (res.patchedResult.core as Record<string, unknown>).cast_sheet as Array<Record<string, unknown>>;
  const bible = (res.patchedResult.core as Record<string, unknown>).scene_bible as Array<Record<string, unknown>>;
  const scenes = (res.patchedResult.platform as Record<string, unknown>).scene_images as Array<Record<string, unknown>>;

  assert.equal(cast[0].signature_props_en, '');
  assert.equal(cast[0].default_outfit_en, 'cream linen shirt');
  assert.equal(bible[0].key_props_en, '');
  assert.equal(scenes[0].spatial_blocking, '');
  assert.equal(scenes[0].overlay_text_vi, '');
  assert.equal('outfit_override_en' in scenes[0], false);
  assert.equal(scenes[0].base_prompt_en, 'Wide shot of CHAR_01 in LOC_01, zero text');
});

test('ERROR PROP_DUPLICATION_RISK: catches white mourning headband in cast_sheet + bareheaded in scene_images, and ignores permanent clothing', () => {
  const mourning6a = makeBase6aResult({
    castSheet: [
      {
        code: 'CHAR_01',
        name: 'Lan',
        role_vi: 'Con dâu',
        visual_dna_vi: 'Nữ 28 tuổi',
        visual_dna_en: '28-year-old Vietnamese woman',
        default_outfit_en: 'dark muted blouse and white mourning headband',
        signature_props_en: 'plastic water bucket'
      }
    ],
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        spatial_blocking: 'CHAR_01 on frame left',
        base_prompt_en: 'Medium shot of CHAR_01 wearing white mourning headband holding a plastic water bucket, zero text',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 1'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        spatial_blocking: 'CHAR_01 on frame left',
        base_prompt_en:
          'Close-up of CHAR_01 bareheaded after the ceremony, water bucket on the floor beside the door, zero text',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 2 sau lễ'
      }
    ]
  });

  const lint = lintProductionJson({ agentId: 'image_gen', result: mourning6a });
  const propErrors = lint.errors.filter((e) => e.code === 'PROP_DUPLICATION_RISK');
  assert.equal(propErrors.length, 2);
  assert.ok(propErrors.some((e) => /headband/i.test(e.messageVi) && e.shotCode === '2A'));
  assert.ok(propErrors.some((e) => /bucket/i.test(e.messageVi) && e.shotCode === '2A'));

  // Anti-false-positive: permanent outfit without removal signal must pass
  const clean6a = makeBase6aResult();
  const cleanLint = lintProductionJson({ agentId: 'image_gen', result: clean6a });
  assert.equal(cleanLint.errors.filter((e) => e.code === 'PROP_DUPLICATION_RISK').length, 0);
});

test('ERROR LIPSYNC_OCCLUSION: catches active hand/mouth occlusion, avoids false positives on passive crying/negation/listener', () => {
  const image6a = makeBase6aResult();
  const bad6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 on frame left wipes face with her hand while speaking emotionally.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'emotional',
        spoken_line_vi: 'Em đã cố gắng hết sức rồi.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        // Passive tears + negated hand occlusion -> MUST NOT trigger error
        motion_prompt_en:
          'CHAR_02 on frame right speaks softly with tears on cheeks and red-rimmed eyes, crying quietly without touching face.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'quiet',
        spoken_line_vi: 'Anh hiểu mà.',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lint = lintProductionJson({
    agentId: 'video_gen',
    result: bad6b,
    upstreamImageResult: image6a
  });
  const lipErrors = lint.errors.filter((e) => e.code === 'LIPSYNC_OCCLUSION');
  assert.equal(lipErrors.length, 1);
  assert.equal(lipErrors[0].shotCode, '1A');

  // Listener wipes face while speaker keeps hands clear -> MUST NOT trigger error
  const listenerOnly6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en:
          'CHAR_01 on frame left speaks calmly with hands at sides; meanwhile CHAR_02 on frame right wipes tears.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Đừng lo lắng nữa.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 on frame right nods slowly while seated.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const listenerLint = lintProductionJson({
    agentId: 'video_gen',
    result: listenerOnly6b,
    upstreamImageResult: image6a
  });
  assert.equal(listenerLint.errors.filter((e) => e.code === 'LIPSYNC_OCCLUSION').length, 0);
});

test('ERROR BLOCKING_DRIFT_6A_6B: catches left/right flip & phantom shot, ignores facing direction', () => {
  const image6a = makeBase6aResult();
  const flipped6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        // CHAR_01 flipped to frame right!
        motion_prompt_en: 'CHAR_01 on frame right nods slowly while speaking to CHAR_02 on frame left.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Anh nghe em nói.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        // Facing left is gaze direction, CHAR_02 still on frame right -> valid!
        motion_prompt_en: 'CHAR_02 on frame right facing left blinks softly while seated.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Anh nghe đây.',
        on_screen_caption_vi: ''
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 smiles softly.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lint = lintProductionJson({
    agentId: 'video_gen',
    result: flipped6b,
    upstreamImageResult: image6a
  });
  const blockErrors = lint.errors.filter((e) => e.code === 'BLOCKING_DRIFT_6A_6B');
  assert.ok(blockErrors.some((e) => e.shotCode === '1A'));
  assert.ok(blockErrors.some((e) => e.shotCode === '2A'));
  assert.equal(blockErrors.some((e) => e.shotCode === '1B'), false);
});

test('ERROR VOICEOVER_SPEAKER_MISMATCH: flags missing male voice, accepts both gender keywords and character name/CHAR_xx', () => {
  const image6a = makeBase6aResult();

  // Case 1: Only describes female voice while CHAR_02 (male) also speaks -> ERROR
  const missingMale6b = makeBase6bResult({
    audioDirection: 'Giọng nữ nhẹ nhàng, nhạc nền êm.',
    voiceover: {
      speaking_style_prompt: 'Giọng nữ miền Bắc dịu dàng, truyền cảm.'
    }
  });
  const lintMissing = lintProductionJson({
    agentId: 'video_gen',
    result: missingMale6b,
    upstreamImageResult: image6a
  });
  assert.equal(lintMissing.errors.filter((e) => e.code === 'VOICEOVER_SPEAKER_MISMATCH').length, 1);

  // Case 2: Mentions character names / CHAR_xx directly without repeating "nam"/"nữ" -> PASS
  const namedSpeakers6b = makeBase6bResult({
    audioDirection: 'Tách biệt nhịp thoại tự nhiên giữa hai nhân vật.',
    voiceover: {
      speaking_style_prompt: 'Lan đọc nhỏ nhẹ, Minh (CHAR_02) đáp điềm tĩnh chắc chắn.'
    }
  });
  const lintNamed = lintProductionJson({
    agentId: 'video_gen',
    result: namedSpeakers6b,
    upstreamImageResult: image6a
  });
  assert.equal(lintNamed.errors.filter((e) => e.code === 'VOICEOVER_SPEAKER_MISMATCH').length, 0);

  // Case 3: on_camera_lipsync speaker_code not in characters_present -> ERROR
  const offScreenSpeaker6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 on frame left speaks gently.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Anh nghe em nói.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 on frame right listens quietly while seated.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Em nói thêm câu nữa.',
        on_screen_caption_vi: ''
      }
    ]
  });
  const lintOffscreen = lintProductionJson({
    agentId: 'video_gen',
    result: offScreenSpeaker6b,
    upstreamImageResult: image6a
  });
  assert.ok(
    lintOffscreen.errors.some(
      (e) => e.code === 'VOICEOVER_SPEAKER_MISMATCH' && e.shotCode === '1B'
    )
  );
});

test('WARNING rules: MOTION_PROMPT_BLOATED, FULL_BODY_HEAVY_LOCOMOTION, and ACTION_DRIFT_6A_6B (posture + hand/prop conflicts with transition whitelist)', () => {
  const image6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'establishing_wide',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        spatial_blocking: 'CHAR_01 on frame left',
        base_prompt_en:
          'Establishing wide shot of CHAR_01 holding a plastic bucket on frame left, zero text',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 1'
      },
      {
        scene: 1,
        shot_code: '1B',
        is_scene_anchor: false,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        spatial_blocking: 'CHAR_02 on frame right',
        base_prompt_en:
          'Close-up of CHAR_02 seated on frame right wiping face with hand, zero text',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 2'
      }
    ]
  });

  const bloatedWordText =
    'CHAR_01 runs across the yard quickly while clasping both hands together tightly and turning her shoulders sharply toward the wooden door in the warm afternoon light with dramatic facial expression and heavy breathing through the entire six second duration of the shot.';

  const warning6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: `${bloatedWordText} She wrings hands anxiously.`,
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        // 6a wipes face -> 6b tugs collar without lowering hand transition
        motion_prompt_en: 'CHAR_02 on frame right tugs his shirt collar nervously while blinking.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lintWarn = lintProductionJson({
    agentId: 'video_gen',
    result: warning6b,
    upstreamImageResult: image6a
  });
  assert.equal(lintWarn.errorCount, 0);
  assert.ok(lintWarn.warnings.some((w) => w.code === 'MOTION_PROMPT_BLOATED' && w.shotCode === '1A'));
  assert.ok(
    lintWarn.warnings.some((w) => w.code === 'FULL_BODY_HEAVY_LOCOMOTION' && w.shotCode === '1A')
  );
  assert.ok(lintWarn.warnings.some((w) => w.code === 'ACTION_DRIFT_6A_6B' && w.shotCode === '1A'));
  assert.ok(lintWarn.warnings.some((w) => w.code === 'ACTION_DRIFT_6A_6B' && w.shotCode === '1B'));

  // With explicit transition verbs + subtle wide-shot movement -> zero warnings
  const smooth6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en:
          'CHAR_01 on frame left sets down the bucket gently, shifts weight, and takes one small step.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en:
          'CHAR_02 on frame right lowers his hand, stands up from the chair, and tugs his collar.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lintSmooth = lintProductionJson({
    agentId: 'video_gen',
    result: smooth6b,
    upstreamImageResult: image6a
  });
  assert.equal(lintSmooth.warningCount, 0);
  assert.equal(lintSmooth.errorCount, 0);
});

test('Handoff Lock 6a -> 6b & Surgical Repair Prompt strip core.quality_audit_meta cleanly', () => {
  const raw6a = attachQualityAuditMetaToResult(makeBase6aResult(), {
    autoPatchedNotes: ['Test note'],
    autoRepairedByAi: false,
    repairPassesUsed: 0,
    repairFallbackUsed: false,
    remainingErrorCount: 0,
    remainingWarningCount: 0,
    auditedAt: '2026-12-14T00:00:00.000Z'
  });

  const stripped = stripQualityAuditMetaFromResult(raw6a);
  assert.equal('quality_audit_meta' in ((stripped?.core as Record<string, unknown>) || {}), false);

  const lock = buildImageToVideoHandoffLock(raw6a);
  assert.ok(lock);
  assert.equal(lock.total_shots, 2);
  assert.deepEqual(lock.required_shot_codes, ['1A', '1B']);
  assert.equal(lock.cast_voice_roster.length, 2);
  assert.equal(lock.cast_voice_roster[0].gender_hint, 'female');
  assert.equal(lock.cast_voice_roster[1].gender_hint, 'male');
  assert.equal(lock.shots[0].character_sides_lock?.CHAR_01, 'left');
  assert.equal(lock.shots[0].character_sides_lock?.CHAR_02, 'right');
  assert.ok(lock.shots[0].spatial_blocking?.includes('CHAR_01'));
  assert.ok(!JSON.stringify(lock).includes('quality_audit_meta'));

  const repairPrompt = buildTargetedSurgicalRepairPrompt({
    agentId: 'image_gen',
    currentResult: raw6a,
    issues: [
      {
        code: 'PROP_DUPLICATION_RISK',
        severity: 'ERROR',
        step: 'image_gen',
        shotCode: '1A',
        messageVi: 'Lỗi test',
        fixInstructionEn: 'Fix transient prop'
      }
    ]
  });
  assert.ok(repairPrompt.includes('[Shot 1A]'));
  assert.equal(repairPrompt.includes('quality_audit_meta'), false);
});

test('Safe Fallback selector rejects degraded or truncated repairs and keeps Auto-Patched original', () => {
  const image6a = makeBase6aResult();
  const original6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 on frame left wipes face while speaking.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Anh nghe em nói.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 on frame right nods calmly while seated.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'calm',
        spoken_line_vi: 'Anh đang nghe.',
        on_screen_caption_vi: ''
      }
    ]
  });
  const origLint = lintProductionJson({
    agentId: 'video_gen',
    result: original6b,
    upstreamImageResult: image6a
  });
  assert.equal(origLint.errorCount, 1);

  // 1. Repaired drops a shot -> MUST fallback
  const droppedShot6b = makeBase6bResult({
    sceneClips: [(original6b.platform.scene_clips as Array<Record<string, unknown>>)[1]]
  });
  const droppedLint = lintProductionJson({
    agentId: 'video_gen',
    result: droppedShot6b,
    upstreamImageResult: image6a
  });
  const resDrop = selectSaferRepairResult({
    agentId: 'video_gen',
    originalResult: original6b,
    originalLint: origLint,
    repairedResult: droppedShot6b,
    repairedLint: droppedLint,
    upstreamImageResult: image6a
  });
  assert.equal(resDrop.usedRepaired, false);
  assert.equal(resDrop.fallbackUsed, true);
  assert.equal(resDrop.selectedResult, original6b);

  // 2. Repaired fixes error -> MUST accept
  const clean6b = makeBase6bResult();
  const cleanLint = lintProductionJson({
    agentId: 'video_gen',
    result: clean6b,
    upstreamImageResult: image6a
  });
  const resClean = selectSaferRepairResult({
    agentId: 'video_gen',
    originalResult: original6b,
    originalLint: origLint,
    repairedResult: clean6b,
    repairedLint: cleanLint,
    upstreamImageResult: image6a
  });
  assert.equal(resClean.usedRepaired, true);
  assert.equal(resClean.fallbackUsed, false);
  assert.equal(resClean.selectedLint.errorCount, 0);
});

// ============================================================================
// MUSE CINEMATIC CONTINUITY & REALISM UPGRADE — 8 NEW RULES + NEXT_SHOT_PREVIEW
// ============================================================================

test('buildImageToVideoHandoffLock attaches compact next_shot_preview (<= 100 chars) on non-final shots', () => {
  const image6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        spatial_blocking: 'CHAR_01 on frame left, CHAR_02 on frame right',
        base_prompt_en: 'CHAR_01 holds a water bucket firmly with both hands at chest level',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Giơ xô nước'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        spatial_blocking: 'CHAR_02 centered',
        base_prompt_en:
          'CHAR_02 soaked with wet hair and damp heavy opaque dark shirt standing bareheaded in the living room',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Ướt sũng sau cú tạt nước'
      }
    ]
  });

  const lock = buildImageToVideoHandoffLock(image6a);
  assert.ok(lock);
  assert.equal(lock.shots.length, 2);
  assert.ok(lock.shots[0].next_shot_preview);
  assert.ok((lock.shots[0].next_shot_preview || '').length <= 100);
  assert.match(lock.shots[0].next_shot_preview || '', /2A/);
  assert.match(lock.shots[0].next_shot_preview || '', /wet\/soaked/i);
  assert.equal(lock.shots[1].next_shot_preview, undefined);
});

test('ERROR RED_SMUDGE_BLOOD_RISK: flags smudged red lipstick in 6a, ignores intentional blood/slap mark, faded lipstick, and negated clauses', () => {
  const bad6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        base_prompt_en: 'Soaked CHAR_01 with wet hair and smudged red lipstick across her mouth',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Ướt sũng tủi nhục'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Intentional blood/slap injury -> must NOT flag
        base_prompt_en: 'CHAR_01 with a split lip, slight blood and smudged red lipstick after the slap mark',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Bị tát chảy máu khóe miệng'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Faded lipstick & negated smudge -> must NOT flag
        base_prompt_en: 'CHAR_01 with faded lipstick and no smudged red lipstick, wet strands clinging to cheek',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Phản ứng bình tĩnh'
      }
    ]
  });

  const lint = lintProductionJson({ agentId: 'image_gen', result: bad6a });
  const redErrors = lint.errors.filter((e) => e.code === 'RED_SMUDGE_BLOOD_RISK');
  assert.equal(redErrors.length, 1);
  assert.equal(redErrors[0].shotCode, '1A');
});

test('WARNING WET_SHEER_FABRIC_RISK: catches multi-word light garments (white cotton polo shirt, soaked wrinkled white polo, damp white tee) and skips opaque/dark/hair-only', () => {
  const img6a = makeBase6aResult({
    castSheet: [
      {
        code: 'CHAR_01',
        name: 'Lan',
        role_vi: 'Con dâu',
        visual_dna_en: 'Vietnamese woman late 20s',
        default_outfit_en: 'white cotton polo shirt and dark trousers',
        signature_props_en: ''
      },
      {
        code: 'CHAR_02',
        name: 'Minh',
        role_vi: 'Chồng',
        visual_dna_en: 'Vietnamese man 30s',
        default_outfit_en: 'black linen shirt',
        signature_props_en: ''
      }
    ],
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Direct multi-word garment: "soaked wrinkled white polo" -> MUST flag
        base_prompt_en: 'CHAR_01 stands in a soaked wrinkled white polo indoors.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Áo polo trắng ướt'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Inherited cast_sheet "white cotton polo shirt" with wet clothes -> MUST flag
        base_prompt_en: 'CHAR_01 stands drenched with clinging wet clothes in the living room.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Ướt từ cast_sheet'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Direct "damp white t-shirt" -> MUST flag
        base_prompt_en: 'CHAR_01 wears a damp white t-shirt after the splash.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Áo thun trắng ướt'
      },
      {
        scene: 4,
        shot_code: '4A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Has opaque non-sheer guard -> PASS
        base_prompt_en:
          'CHAR_01 stands in a soaked white cotton polo shirt, opaque heavy damp cotton fabric, non-sheer.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Đã khóa vải mờ đục'
      },
      {
        scene: 5,
        shot_code: '5A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Only wet hair (tight face close-up) -> must NOT falsely join cast_sheet!
        base_prompt_en: 'Extreme close-up of CHAR_01 eyes with wet hair strands on her cheek.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Chỉ ướt tóc'
      },
      {
        scene: 6,
        shot_code: '6A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        // Dark shirt soaked -> PASS
        base_prompt_en: 'CHAR_02 drenched in his black linen shirt.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Áo tối màu'
      }
    ]
  });

  const lint = lintProductionJson({ agentId: 'image_gen', result: img6a });
  const sheerCodes = lint.warnings
    .filter((w) => w.code === 'WET_SHEER_FABRIC_RISK')
    .map((w) => w.shotCode);
  assert.deepEqual(sheerCodes, ['1A', '2A', '3A']);
});

test('WARNING HEAVY_PROP_ONE_HAND_RISK: flags one-hand / missing-both-hands lift on heavy bucket in 6a & 6b, ignores both hands, static on floor, and empty bucket', () => {
  const img6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        base_prompt_en: 'CHAR_01 raises a heavy water bucket overhead with one hand.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Giơ xô 1 tay'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Safe: both hands at waist level
        base_prompt_en: 'CHAR_01 holds a water bucket firmly with both hands at waist level.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cầm 2 tay chuẩn'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'establishing_wide',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        // Safe: bucket sits on floor + carries empty plastic bucket
        base_prompt_en:
          'A water bucket sits on the tiled floor beside the door; CHAR_01 carries an empty plastic bucket.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Xô đặt sàn / xô rỗng'
      }
    ]
  });

  const lint6a = lintProductionJson({ agentId: 'image_gen', result: img6a });
  const heavy6a = lint6a.warnings.filter((w) => w.code === 'HEAVY_PROP_ONE_HAND_RISK');
  assert.equal(heavy6a.length, 1);
  assert.equal(heavy6a[0].shotCode, '1A');

  const vid6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        // Missing "both hands"
        motion_prompt_en: 'CHAR_01 lifts the water bucket sharply toward the doorway.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 lifts the water bucket with both hands at chest level.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 3,
        shot_code: '3A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 kicks the bucket on the floor and steps back.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });
  const lint6b = lintProductionJson({
    agentId: 'video_gen',
    result: vid6b,
    upstreamImageResult: img6a
  });
  const heavy6b = lint6b.warnings.filter((w) => w.code === 'HEAVY_PROP_ONE_HAND_RISK');
  assert.equal(heavy6b.length, 1);
  assert.equal(heavy6b[0].shotCode, '1A');
});

test('ERROR ACCENT_INCONSISTENCY: flags same speaker switching Northern<->Southern and single-region mismatch, allows intentional multi-region cast', () => {
  const img6a = makeBase6aResult();

  // Case 1: Same CHAR_01 switches Northern -> Southern
  const flip6b = makeBase6bResult({
    voiceover: {
      speaking_style_prompt: 'Giọng Bắc tự nhiên cho cả nam và nữ.'
    },
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 on frame left speaks calmly.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'Northern Vietnamese accent, calm',
        spoken_line_vi: 'Anh nghe em nói đã.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 on frame right answers quietly.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'Southern Vietnamese accent, firm',
        spoken_line_vi: 'Anh đang nghe đây.',
        on_screen_caption_vi: ''
      }
    ]
  });
  const lintFlip = lintProductionJson({
    agentId: 'video_gen',
    result: flip6b,
    upstreamImageResult: img6a
  });
  assert.ok(lintFlip.errors.some((e) => e.code === 'ACCENT_INCONSISTENCY' && e.shotCode === '1B'));

  // Case 2: Intentional multi-region cast (mẹ giọng Bắc, con trai giọng Nam) -> each speaker stays consistent -> PASS
  const multiRegion6b = makeBase6bResult({
    voiceover: {
      speaking_style_prompt: 'Lan (CHAR_01) giọng Bắc nhẹ nhàng, Minh (CHAR_02) giọng Nam trầm ấm.'
    },
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_01 on frame left speaks calmly.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'Northern Vietnamese accent, calm',
        spoken_line_vi: 'Anh nghe em nói đã.',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 on frame right answers quietly.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'Southern Vietnamese accent, firm',
        spoken_line_vi: 'Anh đang nghe đây.',
        on_screen_caption_vi: ''
      }
    ]
  });
  const lintMulti = lintProductionJson({
    agentId: 'video_gen',
    result: multiRegion6b,
    upstreamImageResult: img6a
  });
  assert.equal(lintMulti.errors.filter((e) => e.code === 'ACCENT_INCONSISTENCY').length, 0);
});

test('ERROR CAUSALITY_PREMATURE_RESULT: catches removal command when 6a Start Frame is already bareheaded/on floor with 6b-only fixInstructionEn, ignores past-tense and still-wearing 6a', () => {
  const img6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en:
          'CHAR_01 stands bareheaded with the white mourning headband lying on the floor at her feet.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Khăn tang đã dưới sàn'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en:
          'CHAR_01 stands bareheaded with the white mourning headband lying on the floor at her feet.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Trách móc đã vứt'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en:
          'CHAR_01 is still wearing the coarse white mourning cloth strip tied around her forehead.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Vẫn đang đeo khăn tang'
      }
    ]
  });

  const vid6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 points sternly at CHAR_01.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'cold stern tone',
        // Command while 6a already removed -> ERROR!
        spoken_line_vi: 'Cởi khăn tang ra ngay!',
        on_screen_caption_vi: ''
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 glares down at the floor.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'shocked tone',
        // Past-tense scolding -> PASS!
        spoken_line_vi: 'Sao mày dám vứt khăn tang xuống đất rồi?',
        on_screen_caption_vi: ''
      },
      {
        scene: 3,
        shot_code: '3A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 commands while CHAR_01 reaches up.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'cold stern tone',
        // 6a still wearing -> PASS!
        spoken_line_vi: 'Cởi khăn tang ra ngay!',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lint = lintProductionJson({
    agentId: 'video_gen',
    result: vid6b,
    upstreamImageResult: img6a
  });
  const causalityErrors = lint.errors.filter((e) => e.code === 'CAUSALITY_PREMATURE_RESULT');
  assert.equal(causalityErrors.length, 1);
  assert.equal(causalityErrors[0].shotCode, '1A');
  assert.match(causalityErrors[0].fixInstructionEn, /spoken_line_vi/i);
  assert.match(causalityErrors[0].fixInstructionEn, /motion_prompt_en/i);
  assert.match(causalityErrors[0].fixInstructionEn, /cannot modify Step 6a/i);
});

test('WARNING UNRESOLVED_SETUP_ACTION: catches bucket hold -> soaked next shot without splash verb, ignores when splash verb exists or location changes', () => {
  const img6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en: 'CHAR_02 holds a water bucket with both hands facing CHAR_01.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cầm xô nước'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        base_prompt_en: 'CHAR_01 stands soaked and dripping wet in the living room.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Ướt sũng'
      }
    ]
  });

  const missingSplash6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_02 glares angrily while gripping the water bucket with both hands.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        duration_sec: 5,
        camera_movement: 'Handheld',
        motion_prompt_en: 'CHAR_01 shivers in shock with wet hair clinging to her cheek.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lintMissing = lintProductionJson({
    agentId: 'video_gen',
    result: missingSplash6b,
    upstreamImageResult: img6a
  });
  assert.equal(
    lintMissing.warnings.filter((w) => w.code === 'UNRESOLVED_SETUP_ACTION').length,
    1
  );

  // With splash execution verb -> PASS
  const withSplash6b = makeBase6bResult({
    sceneClips: [
      {
        ...(missingSplash6b.platform.scene_clips as Array<Record<string, unknown>>)[0],
        motion_prompt_en:
          'CHAR_02 swings the water bucket forward with both hands and splashes water toward CHAR_01.'
      },
      (missingSplash6b.platform.scene_clips as Array<Record<string, unknown>>)[1]
    ]
  });
  const lintWithSplash = lintProductionJson({
    agentId: 'video_gen',
    result: withSplash6b,
    upstreamImageResult: img6a
  });
  assert.equal(
    lintWithSplash.warnings.filter((w) => w.code === 'UNRESOLVED_SETUP_ACTION').length,
    0
  );
});

test('WARNING VANISHING_CHARACTER_RISK: catches unexplained disappearance across >=2 open shots in same LOC, ignores exit verb, LOC switch, and solo close-up endings', () => {
  const img6a = makeBase6aResult({
    sceneImages: [
      {
        scene: 1,
        shot_code: '1A',
        is_scene_anchor: true,
        camera_angle: 'establishing_wide',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02', 'CHAR_03'],
        base_prompt_en: 'Three characters standing in living room.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 1'
      },
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'medium_two_shot',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en: 'CHAR_01 and CHAR_02 arguing in living room.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 2'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'establishing_wide',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        base_prompt_en: 'Wide view of CHAR_01 and CHAR_02 alone in living room.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cảnh 3'
      }
    ]
  });

  const vanished6b = makeBase6bResult({
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02', 'CHAR_03'],
        duration_sec: 5,
        camera_movement: 'Static',
        motion_prompt_en: 'CHAR_03 looks down nervously beside the table.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 2,
        shot_code: '2A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Handheld',
        motion_prompt_en: 'CHAR_01 confronts CHAR_02.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      },
      {
        scene: 3,
        shot_code: '3A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Slow push-in',
        motion_prompt_en: 'CHAR_02 turns away slowly.',
        speech_mode: 'silent',
        speaker_code: '',
        delivery_tone_en: '',
        spoken_line_vi: '',
        on_screen_caption_vi: ''
      }
    ]
  });

  const lintVanish = lintProductionJson({
    agentId: 'video_gen',
    result: vanished6b,
    upstreamImageResult: img6a
  });
  assert.equal(
    lintVanish.warnings.filter((w) => w.code === 'VANISHING_CHARACTER_RISK').length,
    1
  );

  // With exit beat ("slips out the doorway") -> PASS
  const exit6b = makeBase6bResult({
    sceneClips: [
      {
        ...(vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[0],
        motion_prompt_en: 'CHAR_03 steps back quietly and slips out the doorway.'
      },
      (vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[1],
      (vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[2]
    ]
  });
  const lintExit = lintProductionJson({
    agentId: 'video_gen',
    result: exit6b,
    upstreamImageResult: img6a
  });
  assert.equal(
    lintExit.warnings.filter((w) => w.code === 'VANISHING_CHARACTER_RISK').length,
    0
  );

  // Solo close-ups remaining -> PASS (no open-room shot reveals empty room)
  const soloEnding6a = makeBase6aResult({
    sceneImages: [
      (img6a.platform.scene_images as Array<Record<string, unknown>>)[0],
      {
        scene: 2,
        shot_code: '2A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        base_prompt_en: 'Close-up of CHAR_01 face.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cận 1'
      },
      {
        scene: 3,
        shot_code: '3A',
        is_scene_anchor: true,
        camera_angle: 'closeup_reaction',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01'],
        base_prompt_en: 'Tight close-up of CHAR_01 eyes.',
        overlay_text_vi: '',
        text_position: 'bottom_safe',
        visual_goal: 'Cận 2'
      }
    ]
  });
  const soloEnding6b = makeBase6bResult({
    sceneClips: [
      (vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[0],
      {
        ...(vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[1],
        characters_present: ['CHAR_01']
      },
      {
        ...(vanished6b.platform.scene_clips as Array<Record<string, unknown>>)[2],
        characters_present: ['CHAR_01']
      }
    ]
  });
  const lintSolo = lintProductionJson({
    agentId: 'video_gen',
    result: soloEnding6b,
    upstreamImageResult: soloEnding6a
  });
  assert.equal(
    lintSolo.warnings.filter((w) => w.code === 'VANISHING_CHARACTER_RISK').length,
    0
  );
});

test('WARNING CAMERA_MONOTONY_WARNING: emits single warning for >=4 consecutive same-family camera movements, ignores varied or <4 runs', () => {
  const makeClip = (idx: number, cam: string) => ({
    scene: idx + 1,
    shot_code: `${idx + 1}A`,
    location_id: 'LOC_01',
    characters_present: ['CHAR_01'],
    duration_sec: 5,
    camera_movement: cam,
    motion_prompt_en: 'CHAR_01 breathes calmly.',
    speech_mode: 'silent',
    speaker_code: '',
    delivery_tone_en: '',
    spoken_line_vi: '',
    on_screen_caption_vi: ''
  });

  const mono6b = makeBase6bResult({
    sceneClips: [
      makeClip(0, 'Slow push-in'),
      makeClip(1, 'Very slow push-in'),
      makeClip(2, 'Gentle dolly in'),
      makeClip(3, 'Slow zoom in')
    ]
  });
  const lintMono = lintProductionJson({ agentId: 'video_gen', result: mono6b });
  const monoWarns = lintMono.warnings.filter((w) => w.code === 'CAMERA_MONOTONY_WARNING');
  assert.equal(monoWarns.length, 1);
  assert.match(monoWarns[0].messageVi, /1A → 4A/);

  // Varied movements -> 0 warnings
  const varied6b = makeBase6bResult({
    sceneClips: [
      makeClip(0, 'Locked tripod static'),
      makeClip(1, 'Subtle handheld breathing'),
      makeClip(2, 'Slow lateral drift'),
      makeClip(3, 'Slow push-in')
    ]
  });
  const lintVaried = lintProductionJson({ agentId: 'video_gen', result: varied6b });
  assert.equal(
    lintVaried.warnings.filter((w) => w.code === 'CAMERA_MONOTONY_WARNING').length,
    0
  );
});

test('WARNING DURATION_TARGET_DRIFT: emits soft WARNING only (never ERROR) when >35% AND >10s off target, zero false positives for within-band / auto / multi-part', () => {
  const makeClipsWithTotalSec = (durations: number[]) =>
    durations.map((dur, idx) => ({
      scene: idx + 1,
      shot_code: `${idx + 1}A`,
      location_id: 'LOC_01',
      characters_present: ['CHAR_01'],
      duration_sec: dur,
      camera_movement: idx % 2 === 0 ? 'Locked tripod static' : 'Subtle handheld breathing',
      motion_prompt_en: 'CHAR_01 breathes steadily.',
      speech_mode: 'silent',
      speaker_code: '',
      delivery_tone_en: '',
      spoken_line_vi: '',
      on_screen_caption_vi: ''
    }));

  const standardPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'standard_45_75' });
  const fastPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'fast_25_40' });
  const autoPolicy = resolveEffectiveVideoDurationPolicy({});
  const seriesPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'series_2_3m' });
  const custom150Policy = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'custom',
    channelCustomSec: 150
  });

  // 1. Underflow: total 25s vs standard_45_75 (45–75s) -> drift 20s (>10s) and 20/45 = 44.4% (>35%) => WARNING only
  const short6b = makeBase6bResult({ sceneClips: makeClipsWithTotalSec([5, 5, 5, 5, 5]) });
  const lintUnder = lintProductionJson({
    agentId: 'video_gen',
    result: short6b,
    targetDurationPolicy: standardPolicy
  });
  const underDrifts = lintUnder.warnings.filter((w) => w.code === 'DURATION_TARGET_DRIFT');
  assert.equal(underDrifts.length, 1);
  assert.equal(underDrifts[0].severity, 'WARNING');
  assert.equal(lintUnder.errors.filter((e) => e.code === 'DURATION_TARGET_DRIFT').length, 0);
  assert.equal(lintUnder.passed, true);
  assert.match(underDrifts[0].messageVi, /25s/);
  assert.match(underDrifts[0].messageVi, /45–75s/);

  // 2. Overflow: total 65s vs fast_25_40 (25–40s) -> drift 25s (>10s) and 25/40 = 62.5% (>35%) => WARNING only
  const long6b = makeBase6bResult({
    sceneClips: makeClipsWithTotalSec([6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 5])
  });
  const lintOver = lintProductionJson({
    agentId: 'video_gen',
    result: long6b,
    targetDurationPolicy: fastPolicy
  });
  const overDrifts = lintOver.warnings.filter((w) => w.code === 'DURATION_TARGET_DRIFT');
  assert.equal(overDrifts.length, 1);
  assert.equal(overDrifts[0].severity, 'WARNING');
  assert.equal(lintOver.errors.filter((e) => e.code === 'DURATION_TARGET_DRIFT').length, 0);
  assert.equal(lintOver.passed, true);

  // 3. Mild drift <= 10s (total 48s vs fast_25_40 25–40s: diff 8s <= 10s) -> 0 warnings
  const mildOver6b = makeBase6bResult({
    sceneClips: makeClipsWithTotalSec([6, 6, 6, 6, 6, 6, 6, 6])
  });
  assert.equal(
    lintProductionJson({
      agentId: 'video_gen',
      result: mildOver6b,
      targetDurationPolicy: fastPolicy
    }).warnings.filter((w) => w.code === 'DURATION_TARGET_DRIFT').length,
    0
  );

  // 4. Mild % drift <= 35% (total 33s vs standard_45_75 45–75s: diff 12s > 10s, but 12/45 = 26.7% <= 35%) -> 0 warnings
  const mildPct6b = makeBase6bResult({
    sceneClips: makeClipsWithTotalSec([6, 6, 6, 5, 5, 5])
  });
  assert.equal(
    lintProductionJson({
      agentId: 'video_gen',
      result: mildPct6b,
      targetDurationPolicy: standardPolicy
    }).warnings.filter((w) => w.code === 'DURATION_TARGET_DRIFT').length,
    0
  );

  // 5. Omitted policy, 'auto', 'series_2_3m', and 'custom' >= 120s (multi-part) -> 0 warnings
  for (const policy of [undefined, null, autoPolicy, seriesPolicy, custom150Policy]) {
    const res = lintProductionJson({
      agentId: 'video_gen',
      result: short6b,
      targetDurationPolicy: policy
    });
    assert.equal(
      res.warnings.filter((w) => w.code === 'DURATION_TARGET_DRIFT').length,
      0,
      `Expected 0 DURATION_TARGET_DRIFT warnings for policy ${policy?.preset ?? 'none'}`
    );
  }
});

test('v8 Auto-Repair prompt includes JSON quote safety, clean language rules, and active Master Style Lock summary', () => {
  const base6a = makeBase6aResult();
  const issues = [
    {
      code: 'LIPSYNC_OCCLUSION' as const,
      severity: 'ERROR' as const,
      step: 'image_gen' as const,
      shotCode: '1A',
      path: 'platform.scene_images[0].base_prompt_en',
      messageVi: 'Tay che miệng',
      fixInstructionEn: 'Keep hands away from mouth while speaking.'
    }
  ];

  // Without styleLockSummary -> backward compatible, still includes JSON quote safety & clean language rules
  const promptNoLock = buildTargetedSurgicalRepairPrompt({
    agentId: 'image_gen',
    currentResult: base6a,
    issues
  });
  assert.match(promptNoLock, /JSON Quote Safety/);
  assert.match(promptNoLock, /'\.\.\.'/);
  assert.match(promptNoLock, /\\"/);
  assert.match(promptNoLock, /100% English/);
  assert.match(promptNoLock, /18-30 words, strictly <= 38 words/);
  assert.ok(!promptNoLock.includes('<channel_style_lock_summary>'));

  // With styleLockSummary -> injects <channel_style_lock_summary> & preservation rule
  const styleSummary = 'Style: Điện ảnh ấm | Visual Style: 35mm realistic cinema | Lighting/Color: warm 3200K';
  const promptWithLock = buildTargetedSurgicalRepairPrompt({
    agentId: 'image_gen',
    currentResult: base6a,
    issues,
    styleLockSummary: styleSummary
  });
  assert.ok(promptWithLock.includes('<channel_style_lock_summary>'));
  assert.ok(promptWithLock.includes(styleSummary));
  assert.match(promptWithLock, /Master Style Lock/);

  // extractStyleLockSummaryForRepair extracts from <channel_style_lock> XML block
  const xmlWithLock = `<channel_profile>{}</channel_profile>\n<channel_style_lock>\n{"style_name_vi":"Phim ấm","visual_style_en":"35mm natural film","camera_lens_en":"50mm prime"}\n</channel_style_lock>`;
  const extractedFromXml = extractStyleLockSummaryForRepair({ contextXml: xmlWithLock });
  assert.ok(extractedFromXml);
  assert.ok(extractedFromXml.includes('Phim ấm'));
  assert.ok(extractedFromXml.includes('35mm natural film'));
  assert.ok(extractedFromXml.includes('50mm prime'));

  // Falls back to enabled styleLock object when XML has no tag
  const extractedFromObj = extractStyleLockSummaryForRepair({
    contextXml: '<channel_profile>{}</channel_profile>',
    styleLock: {
      enabled: true,
      styleNameVi: 'Sạch hiện đại',
      visualStyleEn: 'Clean daylight documentary',
      cameraLensEn: '35mm',
      lightingColorGradeEn: 'neutral daylight',
      negativeStyleEn: 'no neon',
      updatedAt: '2026-01-01T00:00:00Z'
    }
  });
  assert.ok(extractedFromObj);
  assert.ok(extractedFromObj.includes('Clean daylight documentary'));

  // Returns undefined when styleLock is disabled or missing
  assert.equal(
    extractStyleLockSummaryForRepair({
      contextXml: '<channel_profile>{}</channel_profile>',
      styleLock: {
        enabled: false,
        styleNameVi: 'Tắt',
        visualStyleEn: 'Should not leak',
        updatedAt: '2026-01-01T00:00:00Z'
      }
    }),
    undefined
  );
});

test('WARNING DIALECT_LEXICAL_DRIFT_RISK: warns without blocking when spoken_line_vi mixes particles from another dialect region', () => {
  const img6a = makeBase6aResult();
  const vid6b = makeBase6bResult({
    voiceover: {
      speaking_style_prompt: 'Giọng Bắc tự nhiên cho cả hai nhân vật.'
    },
    sceneClips: [
      {
        scene: 1,
        shot_code: '1A',
        location_id: 'LOC_01',
        characters_present: ['CHAR_01', 'CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Locked tripod',
        motion_prompt_en: 'CHAR_01 on frame left speaks calmly.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_01',
        delivery_tone_en: 'Northern Vietnamese accent, calm',
        spoken_line_vi: 'Con hổng làm đâu nghen!',
        on_screen_caption_vi: ''
      },
      {
        scene: 1,
        shot_code: '1B',
        location_id: 'LOC_01',
        characters_present: ['CHAR_02'],
        duration_sec: 5,
        camera_movement: 'Locked tripod',
        motion_prompt_en: 'CHAR_02 on frame right nods gently.',
        speech_mode: 'on_camera_lipsync',
        speaker_code: 'CHAR_02',
        delivery_tone_en: 'Northern Vietnamese accent, gentle',
        spoken_line_vi: 'Vâng ạ, con hiểu rồi nhé.',
        on_screen_caption_vi: ''
      }
    ]
  });

  const linted = lintProductionJson({
    agentId: 'video_gen',
    result: vid6b,
    upstreamImageResult: img6a
  });

  assert.equal(linted.errors.length, 0);
  assert.equal(linted.passed, true);
  const dialectWarnings = linted.warnings.filter((w) => w.code === 'DIALECT_LEXICAL_DRIFT_RISK');
  assert.equal(dialectWarnings.length, 1);
  assert.equal(dialectWarnings[0].shotCode, '1A');
  assert.match(dialectWarnings[0].messageVi, /Giọng Nam.*'hổng'.*'nghen'|'nghen'.*'hổng'/);
});

