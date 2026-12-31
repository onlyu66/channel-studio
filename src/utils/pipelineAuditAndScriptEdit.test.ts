import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgentContextXml,
  getDependentAgentsToMarkStale,
  parseAndValidateAgentJson
} from './contextBuilder';
import { parseAndValidateImportedAgentJson } from './agentJsonImportHelper';
import {
  applyScriptEditDraftToResult,
  computeScriptEditDiff,
  extractScriptEditDraft,
  extractScriptManualEditMeta,
  reassignSpeakerCodeInScriptResult,
  synthesizeVoiceoverCleanFromDraft
} from './scriptManualEditor';
import {
  auditChannelPipelineConsistency,
  auditItemProductionConsistency,
  computeItemScriptSyncStatus
} from './pipelineConsistencyAuditor';
import {
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  DriveMediaAsset,
  PlatformProfile
} from '../types/domain';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import { DEFAULT_PRODUCTION_MODE } from '../config/productionModes.config';

const mockPlatform: PlatformProfile = getPresetPlatformProfiles('uid_test')[0];

const mockChannel: Channel = {
  id: 'ch_audit_1',
  ownerId: 'uid_test',
  name: 'Kênh Tiểu Phẩm Văn Phòng',
  platformId: mockPlatform.id,
  channelType: 'entertainment',
  status: 'active',
  profile: {
    niche: 'Tiểu phẩm công sở hài hước',
    audience: 'Nhân viên văn phòng 22–34 tuổi tại đô thị, hay xem giờ nghỉ trưa và tối 20h–22h',
    tone: 'Hài hước, sắc sảo, đời thường',
    contentLanguage: 'Tiếng Việt',
    contentGenre: 'short_film_drama',
    contentGenreNotes: 'Mỗi tập 2 nhân vật đối thoại nhanh, có cú twist cuối',
    competitors: ['Kênh A', 'Kênh B'],
    resources: {
      hoursPerWeek: 10,
      adBudget: 'Thấp',
      tools: 'Điện thoại + AI tạo ảnh/video',
      showFace: false
    },
    goals90d: 'Đạt 30k follower trong 90 ngày',
    monetization: 'Booking nhãn hàng',
    scaleConditions: {
      minWeeks: 4,
      minWinningFormats: 3,
      maxHoursPerContent: 2,
      signals: ['Đạt 5 video > 100k view']
    }
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};

const mockItem: CalendarItem = {
  id: 'item_ch_audit_1_d1',
  ownerId: 'uid_test',
  channelId: mockChannel.id,
  day: 1,
  topic: 'Khi sếp bảo việc này gấp lắm nhưng gửi lúc 5h59 chiều',
  formatId: mockPlatform.formats[0].id,
  goal: 'tiếp cận',
  pillar: 'Tình huống công sở',
  contentGenre: 'short_film_drama',
  origin: 'planner',
  status: 'ready',
  publishedAt: null,
  publishedUrl: null,
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
};

const mockChars: ChannelCharacter[] = [
  {
    id: 'char_1',
    ownerId: 'uid_test',
    channelId: mockChannel.id,
    code: 'CHAR_01',
    name: 'Tuấn',
    roleVi: 'Nhân viên văn phòng',
    visualDnaVi: 'Nam 27 tuổi, đeo kính',
    visualDnaEn: '27yo Vietnamese man wearing glasses',
    defaultOutfitEn: 'Light blue dress shirt',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'char_2',
    ownerId: 'uid_test',
    channelId: mockChannel.id,
    code: 'CHAR_02',
    name: 'Sếp Hùng',
    roleVi: 'Trưởng phòng',
    visualDnaVi: 'Nam 38 tuổi, áo vest',
    visualDnaEn: '38yo Vietnamese manager in dark blazer',
    defaultOutfitEn: 'Charcoal blazer',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
];

const mockLocations: ChannelLocation[] = [
  {
    id: 'loc_1',
    ownerId: 'uid_test',
    channelId: mockChannel.id,
    code: 'LOC_01',
    nameVi: 'Văn phòng mở giờ tan tầm',
    settingDnaVi: 'Bàn làm việc có đồng hồ 17:59',
    settingDnaEn: 'Modern office desk with wall clock at 17:59',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
];

type PartialAgentResult = {
  core: Record<string, unknown>;
  platform: Record<string, unknown>;
  assumptions?: string[];
  verify_next?: string[];
  sources?: Array<{ title: string; url: string }>;
};

function makeOutput(
  overrides: Omit<Partial<AgentOutput>, 'result'> & {
    agentId: AgentOutput['agentId'];
    result: PartialAgentResult;
  }
): AgentOutput {
  return {
    id: `out_${overrides.agentId}_v${overrides.version ?? 1}`,
    ownerId: 'uid_test',
    channelId: mockChannel.id,
    itemId: overrides.itemId !== undefined ? overrides.itemId : mockItem.id,
    version: overrides.version ?? 1,
    status: overrides.status ?? 'approved',
    inherited: false,
    notes: overrides.notes ?? '',
    createdAt: overrides.createdAt ?? '2026-01-05T10:00:00.000Z',
    approvedAt: overrides.approvedAt !== undefined ? overrides.approvedAt : '2026-01-05T10:05:00.000Z',
    basedOn: overrides.basedOn,
    ...overrides,
    result: {
      assumptions: [],
      verify_next: [],
      sources: [],
      ...overrides.result
    }
  };
}

test('1. Context projection fixes: strategy roadmap OBJECT {d30,d60,d90} reaches planner & analytics', () => {
  const researchOut = makeOutput({
    agentId: 'research',
    itemId: null,
    result: {
      core: {
        niche_summary: 'Ngách tiểu phẩm công sở đang tăng trưởng mạnh',
        audience_pain_points: ['Áp lực tăng ca phút chót'],
        content_angles: [
          {
            title: 'Sếp giao việc 5h59',
            why_it_works: 'Đánh trúng đồng cảm dân văn phòng',
            suggested_format_id: mockPlatform.formats[0].id
          }
        ]
      },
      platform: {
        competitors: [{ name: 'Kênh A', gap: 'Thiếu cú twist cuối' }],
        format_trends: ['POV 45 giây quay 2 góc máy đối đáp']
      }
    }
  });

  const strategyOut = makeOutput({
    agentId: 'strategy',
    itemId: null,
    result: {
      core: {
        positioning: 'Tiểu phẩm công sở không giảng đạo',
        audience_persona: 'Nhân viên 22-34 tuổi',
        tone_guide: 'Tỉnh bơ, châm biếm nhẹ',
        pillars: [{ name: 'Tình huống công sở', ratio: 100, description: 'Chuyện đi làm' }]
      },
      platform: {
        format_mix: [{ format_id: mockPlatform.formats[0].id, ratio: 100 }],
        roadmap: {
          d30: { goal: 'Chốt tuyến nhân vật', kpis: [{ metric_id: 'views', target: '50k' }] },
          d60: { goal: 'Mở rộng series', kpis: [{ metric_id: 'views', target: '150k' }] },
          d90: { goal: 'Nhận booking đầu tiên', kpis: [{ metric_id: 'followers', target: '30k' }] }
        }
      }
    }
  });

  // research -> strategy includes format_trends & suggested_format_id
  const strategyCtx = buildAgentContextXml({
    agentId: 'strategy',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [researchOut]
  });
  assert.match(strategyCtx.contextXml, /format_trends/);
  assert.match(strategyCtx.contextXml, /suggested_format_id/);

  // strategy + research -> planner includes roadmap d30/d60/d90, positioning, tone_guide, audience, format_trends
  const plannerCtx = buildAgentContextXml({
    agentId: 'planner',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [researchOut, strategyOut]
  });
  assert.match(plannerCtx.contextXml, /Chốt tuyến nhân vật/);
  assert.match(plannerCtx.contextXml, /Nhận booking đầu tiên/);
  assert.match(plannerCtx.contextXml, /Tiểu phẩm công sở không giảng đạo/);
  assert.match(plannerCtx.contextXml, /Nhân viên văn phòng 22–34 tuổi/);
  assert.match(plannerCtx.contextXml, /POV 45 giây quay 2 góc máy đối đáp/);

  // strategy -> analytics also receives roadmap kpis from OBJECT form
  const analyticsCtx = buildAgentContextXml({
    agentId: 'analytics',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [strategyOut]
  });
  assert.match(analyticsCtx.contextXml, /150k/);
  assert.match(analyticsCtx.contextXml, /30k/);
});

test('2. Context projection fixes: packaging gets dialogue_lines; QA gets bible+CTA+pruned review_package; 7b gets required_fixes+tone_guide+audience', () => {
  const strategyOut = makeOutput({
    agentId: 'strategy',
    itemId: null,
    result: {
      core: {
        positioning: 'Tiểu phẩm công sở tỉnh bơ',
        tone_guide: 'Khẩu khí đời thường'
      },
      platform: {}
    }
  });
  const scriptOut = makeOutput({
    agentId: 'script',
    result: {
      core: {
        key_message: 'Cười ra nước mắt chuyện giao việc 5h59',
        content_genre: 'short_film_drama',
        script_mode: 'dialogue_screenplay'
      },
      platform: {
        hooks: ['5h59 rồi mà sếp vẫn gọi'],
        script: { hook: 'H', problem: 'P', main: 'M', climax: 'C', cta: 'CTA' },
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Tuấn', line_vi: 'Em chuẩn bị tắt máy rồi sếp ơi!' }
        ],
        voiceover_clean: 'Em chuẩn bị tắt máy rồi sếp ơi!'
      }
    }
  });
  const imageGenOut = makeOutput({
    agentId: 'image_gen',
    result: {
      core: {
        visual_style_guide: 'Warm office tungsten',
        character_consistency_notes: 'Keep glasses on CHAR_01',
        cast_sheet: [{ code: 'CHAR_01', name: 'Tuấn' }],
        scene_bible: [{ id: 'LOC_01', name_vi: 'Văn phòng' }]
      },
      platform: {
        aspect_ratio: '9:16',
        cover_image: {
          base_prompt_en: 'SUPER_LONG_ENGLISH_COVER_PROMPT_SHOULD_BE_PRUNED_FOR_QA',
          overlay_text_vi: '5h59 sếp gọi'
        },
        scene_images: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            location_id: 'LOC_01',
            base_prompt_en: 'SUPER_LONG_ENGLISH_SCENE_PROMPT_SHOULD_BE_PRUNED',
            overlay_text_vi: '5h59 chiều'
          }
        ]
      }
    }
  });
  const videoGenOut = makeOutput({
    agentId: 'video_gen',
    result: {
      core: { pacing_plan: 'Fast cut', audio_direction: 'Crisp dialogue' },
      platform: {
        voiceover: { voice_preset: 'Puck', clean_text_vi: 'Em chuẩn bị tắt máy rồi sếp ơi!' },
        background_music: { lyria_prompt_en: 'Upbeat office jazz', bpm: 112 },
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            duration_sec: 5,
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_01',
            motion_prompt_en: 'SUPER_LONG_MOTION_PROMPT_SHOULD_BE_PRUNED',
            spoken_line_vi: 'Em chuẩn bị tắt máy rồi sếp ơi!'
          }
        ]
      }
    }
  });
  const qaOut = makeOutput({
    agentId: 'qa',
    result: {
      core: { summary: 'Cần sửa nhẹ câu kết' },
      platform: {
        pass: true,
        scores: { positioning: 8, appeal: 8, honesty: 9, originality: 8, policy: 9 },
        issues: [{ severity: 'low', text: 'Câu kết hơi dài' }],
        required_fixes: ['Rút gọn câu kết dưới 12 từ để hợp TikTok']
      }
    }
  });

  // Packaging receives dialogue_lines
  const packCtx = buildAgentContextXml({
    agentId: 'packaging',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [strategyOut, scriptOut],
    itemId: mockItem.id,
    calendarItem: mockItem
  });
  assert.match(packCtx.contextXml, /Em chuẩn bị tắt máy rồi sếp ơi!/);

  // Video Edit prunes heavy English prompts but preserves shot_code
  const editCtx = buildAgentContextXml({
    agentId: 'video_edit',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [scriptOut, imageGenOut, videoGenOut],
    itemId: mockItem.id,
    calendarItem: mockItem
  });
  assert.doesNotMatch(editCtx.contextXml, /SUPER_LONG_ENGLISH_SCENE_PROMPT_SHOULD_BE_PRUNED/);
  assert.doesNotMatch(editCtx.contextXml, /SUPER_LONG_MOTION_PROMPT_SHOULD_BE_PRUNED/);
  assert.match(editCtx.contextXml, /"shot_code":"1A"/);

  // QA receives <channel_characters>, <channel_locations>, ctaMechanisms, cast_sheet, and prunes heavy English prompts
  const qaCtx = buildAgentContextXml({
    agentId: 'qa',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [strategyOut, scriptOut, imageGenOut, videoGenOut],
    itemId: mockItem.id,
    calendarItem: mockItem,
    channelCharacters: mockChars,
    channelLocations: mockLocations
  });
  assert.match(qaCtx.contextXml, /<channel_characters>/);
  assert.match(qaCtx.contextXml, /<channel_locations>/);
  assert.match(qaCtx.contextXml, /ctaMechanisms/);
  assert.match(qaCtx.contextXml, /cast_sheet/);
  assert.doesNotMatch(qaCtx.contextXml, /SUPER_LONG_ENGLISH_COVER_PROMPT_SHOULD_BE_PRUNED_FOR_QA/);
  assert.doesNotMatch(qaCtx.contextXml, /SUPER_LONG_MOTION_PROMPT_SHOULD_BE_PRUNED/);

  // 7b Post Publisher receives required_fixes, strategy.tone_guide, and channel.audience
  const pubCtx = buildAgentContextXml({
    agentId: 'post_publisher',
    channel: mockChannel,
    platformProfile: mockPlatform,
    approvedOutputs: [strategyOut, scriptOut, qaOut],
    itemId: mockItem.id,
    calendarItem: mockItem
  });
  assert.match(pubCtx.contextXml, /Rút gọn câu kết dưới 12 từ để hợp TikTok/);
  assert.match(pubCtx.contextXml, /Khẩu khí đời thường/);
  assert.match(pubCtx.contextXml, /Nhân viên văn phòng 22–34 tuổi/);
});

test('3. Stale dependency graph: approving 6a/6b/6c marks QA & 7b stale; video_edit fallback preserves shot_code', () => {
  const from6a = getDependentAgentsToMarkStale('image_gen');
  assert.ok(from6a.includes('video_gen'));
  assert.ok(from6a.includes('video_edit'));
  assert.ok(from6a.includes('qa'));
  assert.ok(from6a.includes('post_publisher'));

  const from6c = getDependentAgentsToMarkStale('video_edit');
  assert.ok(from6c.includes('qa'));
  assert.ok(from6c.includes('post_publisher'));

  const fromScript = getDependentAgentsToMarkStale('script');
  assert.ok(fromScript.includes('packaging'));
  assert.ok(fromScript.includes('production'));
  assert.ok(fromScript.includes('image_gen'));
  assert.ok(fromScript.includes('video_gen'));
  assert.ok(fromScript.includes('video_edit'));
  assert.ok(fromScript.includes('qa'));
  assert.ok(fromScript.includes('post_publisher'));
  assert.ok(fromScript.includes('adapter'));

  const parsed6c = parseAndValidateAgentJson(
    JSON.stringify({
      core: { pacing_plan: 'Fast', audio_direction: 'Clean' },
      platform: {
        scene_clips: [
          { scene: 1, shot_code: '1A', duration_sec: 4, spoken_line_vi: 'Mở màn' },
          { scene: 1, shot_code: '1B', duration_sec: 5, spoken_line_vi: 'Phản ứng' }
        ]
      }
    }),
    'video_edit'
  );
  assert.equal(parsed6c.valid, true);
  if (parsed6c.valid) {
    const cuts = parsed6c.data.platform.timeline_cuts as Array<Record<string, unknown>>;
    assert.equal(cuts.length, 2);
    assert.equal(cuts[0].shot_code, '1A');
    assert.equal(cuts[1].shot_code, '1B');
  }

  const parsedImpact = parseAndValidateImportedAgentJson({
    agentId: 'video_edit',
    rawText: JSON.stringify({
      core: { edit_strategy: 'Cắt nhanh đầu', audio_mastering_plan: 'Ducking -18dB' },
      platform: {
        master_specs: {
          aspect_ratio: '9:16',
          target_fps: 30,
          resolution_preset: '1080x1920',
          estimated_final_duration_sec: 4,
          silence_trim_ms: 220
        },
        timeline_cuts: [
          {
            scene: 1,
            shot_code: '1A',
            start_sec: 0,
            end_sec: 4,
            duration_sec: 4,
            visual_source_preference: 'video_first',
            camera_effect: 'none',
            zoom_intensity: 1,
            transition_in: 'cut',
            transition_duration_sec: 0,
            overlay_caption_vi: 'Đập bàn!',
            caption_position: 'bottom_safe',
            sfx_cue: 'impact'
          }
        ],
        caption_styling: {
          font_family: 'Be Vietnam Pro',
          font_weight: '700',
          text_color: '#FFFFFF',
          stroke_color: '#0F172A',
          background_scrim_opacity: 0.6,
          highlight_keywords_vi: ['Đập bàn']
        },
        nle_export_notes: 'Xuất CapCut.'
      },
      assumptions: [],
      verify_next: []
    })
  });
  assert.equal(parsedImpact.ok, true);

  const parsedInvalidSfx = parseAndValidateImportedAgentJson({
    agentId: 'video_edit',
    rawText: JSON.stringify({
      core: { edit_strategy: 'Cắt nhanh đầu', audio_mastering_plan: 'Ducking -18dB' },
      platform: {
        master_specs: {
          aspect_ratio: '9:16',
          target_fps: 30,
          resolution_preset: '1080x1920',
          estimated_final_duration_sec: 4,
          silence_trim_ms: 220
        },
        timeline_cuts: [
          {
            scene: 1,
            shot_code: '1A',
            start_sec: 0,
            end_sec: 4,
            duration_sec: 4,
            visual_source_preference: 'video_first',
            camera_effect: 'none',
            zoom_intensity: 1,
            transition_in: 'cut',
            transition_duration_sec: 0,
            overlay_caption_vi: 'Đập bàn!',
            caption_position: 'bottom_safe',
            sfx_cue: 'boom_invalid'
          }
        ],
        caption_styling: {
          font_family: 'Be Vietnam Pro',
          font_weight: '700',
          text_color: '#FFFFFF',
          stroke_color: '#0F172A',
          background_scrim_opacity: 0.6,
          highlight_keywords_vi: []
        },
        nle_export_notes: 'Xuất CapCut.'
      },
      assumptions: [],
      verify_next: []
    })
  });
  assert.equal(parsedInvalidSfx.ok, false);
  const enumErr = parsedInvalidSfx.errors.find((e) => e.code === 'INVALID_ENUM');
  assert.ok(enumErr, 'Expected INVALID_ENUM error for boom_invalid');
  assert.match(enumErr.messageVi, /"whoosh_soft", "riser", "pop", "impact", "none"/);
});

test('4. Manual Script Editor: extract, edit, synthesize voiceover_clean, diff summary & Firestore-safe metadata', () => {
  const baseResult = {
    core: {
      key_message: 'Cũ: Áp lực tăng ca',
      content_genre: 'short_film_drama',
      script_mode: 'dialogue_screenplay',
      story_beats: ['Mở đầu 5h59', 'Sếp nhắn tin'],
      evidence: ['Đồng hồ 17:59']
    },
    platform: {
      hooks: ['5h59 rồi mà sếp vẫn gọi'],
      script: {
        hook: '5h59 Tuấn đang tắt máy',
        problem: 'Sếp Hùng bước ra giao việc gấp',
        main: 'Tuấn viện lý do đi đón con',
        climax: 'Sếp bảo việc này là đặt trà sữa cho phòng',
        cta: 'Sếp bạn có hay đánh úp 5h59 không?'
      },
      dialogue_lines: [
        {
          scene_no: 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Tuấn',
          emotion_tone: 'Mệt mỏi',
          stage_direction: 'Đóng laptop',
          line_vi: 'Đúng 6 giờ rồi, về thôi!'
        },
        {
          scene_no: 2,
          speaker_code: 'CHAR_02',
          speaker_name: 'Sếp Hùng',
          emotion_tone: 'Gấp gáp',
          stage_direction: 'Vỗ vai Tuấn',
          line_vi: 'Tuấn ơi, ở lại xử lý gấp việc này cho anh!'
        }
      ],
      voiceover_clean: 'Đúng 6 giờ rồi, về thôi! Tuấn ơi, ở lại xử lý gấp việc này cho anh!',
      on_screen_captions: ['17:59 chiều thứ Sáu', 'Sếp xuất hiện bất ngờ'],
      format_id: mockPlatform.formats[0].id
    },
    assumptions: ['Quay 1 máy'],
    verify_next: ['Test 2 hook'],
    sources: []
  };

  const draft = extractScriptEditDraft(baseResult, 'short_film_drama', mockPlatform.formats[0].id);
  assert.equal(computeScriptEditDiff(baseResult, draft).hasChanges, false);

  draft.script.hook = '5h58 Tuấn đã đeo balo sẵn sàng chạy trốn';
  draft.dialogue_lines[1].line_vi = 'Tuấn ơi, khoan về, chốt đơn trà sữa giúp anh cái!';
  draft.voiceover_clean = synthesizeVoiceoverCleanFromDraft(draft);

  const diff = computeScriptEditDiff(baseResult, draft);
  assert.equal(diff.hasChanges, true);
  assert.ok(diff.changedFields.includes('platform.script.hook'));
  assert.ok(diff.changedFields.includes('platform.dialogue_lines'));
  assert.ok(diff.changedFields.includes('platform.voiceover_clean'));
  assert.match(diff.summaryVi, /Cảnh 2/);

  const applied = applyScriptEditDraftToResult({
    prevResult: baseResult,
    draft,
    previousVersion: 1,
    editedAtIso: '2026-01-06T12:00:00.000Z'
  });

  const savedOutput = makeOutput({
    agentId: 'script',
    version: 2,
    status: 'approved',
    approvedAt: '2026-01-06T12:00:00.000Z',
    createdAt: '2026-01-06T12:00:00.000Z',
    notes: `[Tự chỉnh sửa kịch bản] ${applied.diff.summaryVi}`,
    result: applied.result
  });

  const extractedMeta = extractScriptManualEditMeta(savedOutput);
  assert.ok(extractedMeta);
  assert.equal(extractedMeta?.previousVersion, 1);
  assert.equal(extractedMeta?.isManualEdit, true);
  assert.match(extractedMeta?.summaryVi || '', /Thoại nhân vật/);
});

test('5. Deterministic 14-Rule Consistency Auditor detects cross-step mismatches AND manual script edit sync requirements', () => {
  // Channel pipeline checks (Rules 1-3)
  const badStrategy = makeOutput({
    agentId: 'strategy',
    itemId: null,
    version: 2,
    result: {
      core: { pillars: [{ name: 'Trụ cột A', ratio: 60 }, { name: 'Trụ cột B', ratio: 40 }] },
      platform: { format_mix: [{ format_id: 'NON_EXISTENT_FORMAT', ratio: 100 }] }
    }
  });
  const stalePlanner = makeOutput({
    agentId: 'planner',
    itemId: null,
    version: 1,
    status: 'stale',
    basedOn: { strategy: 1 },
    result: {
      core: { ideas: [{ id: 'idea_1', pillar: 'Trụ cột Lạ', goal: 'tiếp cận' }] },
      platform: { calendar: [{ day: 1, idea_id: 'idea_1', format_id: 'INVALID_FMT' }] }
    }
  });
  const chReport = auditChannelPipelineConsistency({
    channel: mockChannel,
    platformProfile: mockPlatform,
    outputs: [badStrategy, stalePlanner],
    items: [mockItem]
  });
  assert.ok(chReport.findings.some((f) => f.ruleCode === 'R1'));
  assert.ok(chReport.findings.some((f) => f.ruleCode === 'R2'));
  assert.ok(chReport.findings.some((f) => f.ruleCode === 'R3'));

  // Item production checks (Rules 4-14)
  const editedScriptV2 = makeOutput({
    agentId: 'script',
    version: 2,
    status: 'approved',
    createdAt: '2026-01-06T12:00:00.000Z',
    approvedAt: '2026-01-06T12:00:00.000Z',
    notes: '[Tự chỉnh sửa kịch bản] Đã chỉnh sửa: Thoại nhân vật (Cảnh 2).',
    result: {
      core: {
        key_message: 'Hài văn phòng',
        content_genre: 'short_film_drama',
        script_mode: 'dialogue_screenplay',
        manual_edit_meta: {
          isManualEdit: true,
          editedAt: '2026-01-06T12:00:00.000Z',
          previousVersion: 1,
          changedFields: ['platform.dialogue_lines'],
          summaryVi: 'Đã chỉnh sửa: Thoại nhân vật (Cảnh 2).',
          suggestedSyncNoteVi: 'Đồng bộ thoại Cảnh 2'
        }
      },
      platform: {
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Tuấn', line_vi: 'Chào sếp em về sớm ạ!' },
          { scene_no: 2, speaker_code: 'CHAR_02', speaker_name: 'Sếp Hùng', line_vi: 'Khoan đã, đặt trà sữa giúp anh!' }
        ],
        voiceover_clean: 'Chào sếp em về sớm ạ! Khoan đã, đặt trà sữa giúp anh!'
      }
    }
  });

  const oldPackaging = makeOutput({
    agentId: 'packaging',
    version: 1,
    status: 'stale',
    basedOn: { script: 1 },
    createdAt: '2026-01-05T10:00:00.000Z',
    approvedAt: '2026-01-05T10:05:00.000Z',
    result: {
      core: { summary: 'Pack' },
      platform: { cover_text: '5h59 sếp gọi tăng ca' }
    }
  });

  const oldImageGen = makeOutput({
    agentId: 'image_gen',
    version: 1,
    status: 'stale',
    basedOn: { script: 1 },
    createdAt: '2026-01-05T10:10:00.000Z',
    approvedAt: '2026-01-05T10:15:00.000Z',
    result: {
      core: {
        cast_sheet: [{ code: 'CHAR_01', name: 'Tuấn' }], // Missing CHAR_02!
        scene_bible: [{ id: 'LOC_01', name_vi: 'Văn phòng' }]
      },
      platform: {
        cover_image: { overlay_text_vi: 'Bí quyết nấu ăn cực ngon' }, // Drifted cover_text!
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01'] },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_01'] }
        ]
      }
    }
  });

  const oldVideoGen = makeOutput({
    agentId: 'video_gen',
    version: 1,
    status: 'stale',
    basedOn: { script: 1 },
    createdAt: '2026-01-05T10:20:00.000Z',
    approvedAt: '2026-01-05T10:25:00.000Z',
    result: {
      core: {},
      platform: {
        scene_clips: [
          {
            scene: 1,
            shot_code: '1A',
            characters_present: ['CHAR_01'],
            speech_mode: 'on_camera_lipsync',
            speaker_code: 'CHAR_02', // Not in characters_present -> R6!
            spoken_line_vi: 'Một câu hoàn toàn khác không hề liên quan gì đến kịch bản gốc'
          }
          // Missing 2A -> R8!
        ]
      }
    }
  });

  const oldVideoEdit = makeOutput({
    agentId: 'video_edit',
    version: 1,
    status: 'stale',
    basedOn: { script: 1 },
    createdAt: '2026-01-05T10:30:00.000Z',
    approvedAt: '2026-01-05T10:35:00.000Z',
    result: {
      core: {},
      platform: {
        timeline_cuts: [{ scene: 1, start_sec: 0, end_sec: 5, duration_sec: 5 }] // Missing shot_code -> R8!
      }
    }
  });

  const oldAsset: DriveMediaAsset = {
    id: 'asset_voice_1',
    ownerId: 'uid_test',
    channelId: mockChannel.id,
    itemId: mockItem.id,
    outputId: oldVideoGen.id,
    agentId: 'video_gen',
    sceneNumber: null,
    slotKey: 'voiceover_wav',
    kind: 'audio',
    source: 'api_generated',
    productionModeAtCreation: DEFAULT_PRODUCTION_MODE,
    fileName: 'voiceover.wav',
    mimeType: 'audio/wav',
    sizeBytes: 120000,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only',
    createdAt: '2026-01-05T10:26:00.000Z', // Created BEFORE script v2 edit!
    updatedAt: '2026-01-05T10:26:00.000Z'
  };

  const itemReport = auditItemProductionConsistency({
    channel: mockChannel,
    platformProfile: mockPlatform,
    item: mockItem,
    outputs: [editedScriptV2, oldPackaging, oldImageGen, oldVideoGen, oldVideoEdit],
    channelCharacters: mockChars,
    channelLocations: mockLocations,
    mediaAssets: [oldAsset]
  });

  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R5'), 'Should flag missing CHAR_02 in 6a cast_sheet');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R6'), 'Should flag lipsync speaker not in frame');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R8'), 'Should flag shot_code drift in 6b & 6c');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R9'), 'Should flag cover_text drift 5->6a');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R10'), 'Should flag spoken_line_vi drift 4->6b');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R13'), 'Should flag downstream steps outdated vs edited script v2');
  assert.ok(itemReport.findings.some((f) => f.ruleCode === 'R14'), 'Should flag voice asset older than edited script v2');
  assert.ok(itemReport.scriptSyncBanner?.isManualEdit);
  assert.equal(itemReport.scriptSyncBanner?.latestScriptVersion, 2);

  const syncStatus = computeItemScriptSyncStatus({
    item: mockItem,
    outputs: [editedScriptV2, oldPackaging, oldVideoGen],
    mediaAssets: [oldAsset]
  });
  assert.equal(syncStatus.needsSync, true);
  assert.ok(syncStatus.outdatedSteps.includes('packaging'));
  assert.ok(syncStatus.outdatedSteps.includes('video_gen'));
  assert.ok(syncStatus.outdatedMediaKinds.includes('voice'));
  assert.equal(syncStatus.outdatedMediaAssetsCount, 1);
});

test('R5 ignores SILENT beats and R7 compares shot-level vs scene-level granularity accurately', () => {
  const scriptWithSilent = makeOutput({
    agentId: 'script',
    version: 1,
    status: 'approved',
    result: {
      core: {},
      platform: {
        voiceover_clean: 'Chào em. Mình về nhà thôi.',
        dialogue_lines: [
          { scene_no: 1, speaker_code: 'CHAR_01', line_vi: 'Chào em.' },
          { scene_no: 1, speaker_code: 'SILENT', line_vi: '' },
          { scene_no: 2, speaker_code: 'CHAR_02', line_vi: 'Mình về nhà thôi.' },
          { scene_no: 3, speaker_code: 'SILENT', line_vi: '' }
        ]
      }
    }
  });

  const shotLevelProd = makeOutput({
    agentId: 'production',
    version: 1,
    status: 'draft',
    basedOn: { script: 1 },
    result: {
      core: { offline_generated_meta: { engine: 'offline_wave1' } },
      platform: {
        shot_list: [
          { scene: 'Cảnh 1 · 1A (3s)', visual: 'a', audio_or_dialogue: 'CHAR_01: Chào em.' },
          { scene: 'Cảnh 1 · 1B (2.5s)', visual: 'b', audio_or_dialogue: '[SILENT]' },
          { scene: 'Cảnh 2 · 2A (3.5s)', visual: 'c', audio_or_dialogue: 'CHAR_02: Mình về nhà thôi.' },
          { scene: 'Cảnh 2 · 2B (2s)', visual: 'd', audio_or_dialogue: 'CHAR_01: Ừ.' },
          { scene: 'Cảnh 3 · 3A (2.5s)', visual: 'e', audio_or_dialogue: '[SILENT]' }
        ]
      }
    }
  });

  const matchingImageGen = makeOutput({
    agentId: 'image_gen',
    version: 1,
    status: 'draft',
    basedOn: { script: 1, production: 1 },
    result: {
      core: {
        cast_sheet: [{ code: 'CHAR_01' }, { code: 'CHAR_02' }]
      },
      platform: {
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01'] },
          { scene: 1, shot_code: '1B', characters_present: ['CHAR_01'] },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_02'] },
          { scene: 2, shot_code: '2B', characters_present: ['CHAR_01'] },
          { scene: 3, shot_code: '3A', characters_present: ['CHAR_02'] }
        ]
      }
    }
  });

  // Case 1: SILENT excluded from R5 and 5 shots == 5 shots in R7 -> no R5/R7 findings
  const cleanReport = auditItemProductionConsistency({
    channel: mockChannel,
    platformProfile: mockPlatform,
    item: mockItem,
    outputs: [scriptWithSilent, shotLevelProd, matchingImageGen],
    channelCharacters: mockChars,
    channelLocations: mockLocations,
    mediaAssets: []
  });
  assert.ok(!cleanReport.findings.some((f) => f.ruleCode === 'R5'), 'SILENT must not trigger R5');
  assert.ok(!cleanReport.findings.some((f) => f.ruleCode === 'R7'), '5 shot-level rows vs 5 scene_images across 3 scenes must not trigger R7');

  // Case 2: Shot-level mismatch (5 shots vs 2 shots) -> must trigger R7
  const shortImageGen = makeOutput({
    agentId: 'image_gen',
    version: 2,
    status: 'draft',
    basedOn: { script: 1, production: 1 },
    result: {
      core: {
        cast_sheet: [{ code: 'CHAR_01' }, { code: 'CHAR_02' }]
      },
      platform: {
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01'] },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_02'] }
        ]
      }
    }
  });
  const mismatchShotReport = auditItemProductionConsistency({
    channel: mockChannel,
    platformProfile: mockPlatform,
    item: mockItem,
    outputs: [scriptWithSilent, shotLevelProd, shortImageGen],
    channelCharacters: mockChars,
    channelLocations: mockLocations,
    mediaAssets: []
  });
  const r7ShotFinding = mismatchShotReport.findings.find((f) => f.ruleCode === 'R7');
  assert.ok(r7ShotFinding, '5 shots vs 2 shots must trigger R7');
  assert.match(r7ShotFinding!.detailVi, /5 shot.*2 shot/);

  // Case 3: Legacy scene-level Step 6 (5 scenes) vs 3 scenes in 6a -> must still trigger R7
  const sceneLevelProd = makeOutput({
    agentId: 'production',
    version: 2,
    status: 'approved',
    basedOn: { script: 1 },
    result: {
      core: {},
      platform: {
        shot_list: [
          { scene: 'Cảnh 1 (0:00–0:05)', visual: 'a', audio_or_dialogue: 'x' },
          { scene: 'Cảnh 2 (0:05–0:10)', visual: 'b', audio_or_dialogue: 'y' },
          { scene: 'Cảnh 3 (0:10–0:15)', visual: 'c', audio_or_dialogue: 'z' },
          { scene: 'Cảnh 4 (0:15–0:20)', visual: 'd', audio_or_dialogue: 'w' },
          { scene: 'Cảnh 5 (0:20–0:25)', visual: 'e', audio_or_dialogue: 'q' }
        ]
      }
    }
  });
  const legacySceneReport = auditItemProductionConsistency({
    channel: mockChannel,
    platformProfile: mockPlatform,
    item: mockItem,
    outputs: [scriptWithSilent, sceneLevelProd, matchingImageGen],
    channelCharacters: mockChars,
    channelLocations: mockLocations,
    mediaAssets: []
  });
  const r7SceneFinding = legacySceneReport.findings.find((f) => f.ruleCode === 'R7');
  assert.ok(r7SceneFinding, '5 scene-level rows vs 3 distinct scenes must trigger R7');
  assert.match(r7SceneFinding!.detailVi, /5 nhóm cảnh.*3 nhóm cảnh/);
});

test('reassignSpeakerCodeInScriptResult updates matching lines, preserves unrelated speakers & SILENT beats, and writes manual_edit_meta', () => {
  const prevResult = {
    core: {
      key_message: 'Gia đình quê',
      content_genre: 'short_film_drama',
      script_mode: 'dialogue_screenplay'
    },
    platform: {
      dialogue_lines: [
        { scene_no: 1, speaker_code: 'CHAR_06', speaker_name: 'Bà Hạnh', line_vi: 'Anh đừng đi nữa!' },
        { scene_no: 1, speaker_code: 'SILENT', speaker_name: '', stage_direction: 'Mưa rơi ngoài hiên', line_vi: '' },
        { scene_no: 2, speaker_code: 'CHAR_12', speaker_name: 'Bà Tuyết', line_vi: 'Vào nhà đi con.' },
        { scene_no: 2, speaker_code: 'CHAR_06', speaker_name: 'Bà Hạnh', line_vi: 'Con tự quyết định được.' },
        { scene_no: 2, speaker_code: 'SILENT', speaker_name: 'SILENT', stage_direction: 'Lặng người', line_vi: '' }
      ],
      voiceover_clean: 'Anh đừng đi nữa! Vào nhà đi con. Con tự quyết định được.'
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const reassigned = reassignSpeakerCodeInScriptResult({
    prevResult,
    fromCode: 'CHAR_06',
    toCode: 'CHAR_14',
    toName: 'Hạnh',
    previousVersion: 2,
    editedAtIso: '2026-02-01T09:00:00.000Z'
  });

  assert.equal(reassigned.replacedCount, 2);
  const lines = (reassigned.result.platform as { dialogue_lines: Array<Record<string, unknown>> }).dialogue_lines;
  assert.equal(lines.length, 5, 'Must keep all 5 rows including empty SILENT beats');
  assert.equal(lines[0].speaker_code, 'CHAR_14');
  assert.equal(lines[0].speaker_name, 'Hạnh');
  assert.equal(lines[1].speaker_code, 'SILENT');
  assert.equal(lines[1].line_vi, '');
  assert.equal(lines[2].speaker_code, 'CHAR_12');
  assert.equal(lines[2].speaker_name, 'Bà Tuyết');
  assert.equal(lines[3].speaker_code, 'CHAR_14');
  assert.equal(lines[3].speaker_name, 'Hạnh');
  assert.equal(lines[4].speaker_code, 'SILENT');
  assert.equal(lines[4].line_vi, '');

  const meta = (reassigned.result.core as Record<string, unknown>).manual_edit_meta as Record<string, unknown>;
  assert.ok(meta);
  assert.equal(meta.isManualEdit, true);
  assert.equal(meta.previousVersion, 2);
  assert.deepEqual(meta.changedFields, ['dialogue_lines']);
});
