import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentResultPayload } from '../types/domain';
import {
  attachQualityAuditMetaToResult,
  autoPatchProductionJson,
  buildImageToVideoHandoffLock,
  buildTargetedSurgicalRepairPrompt,
  lintProductionJson,
  selectSaferRepairResult,
  stripQualityAuditMetaFromResult
} from './productionJsonQualityLinter';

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
