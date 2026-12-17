import { AgentId } from '../types/domain';

/**
 * Cấu hình chiếu ngữ cảnh (Context Projection - Mục 2).
 * Có thể chỉnh sửa để điều chỉnh các trường được phép gửi đi cho từng Agent.
 *
 * Lưu ý kiểm tra mâu thuẫn với systemInstruction:
 * - Packaging Agent: systemInstruction nhắc tới "phù hợp với cơ chế phân phối của nền tảng của kênh",
 *   nên bên cạnh {hookGuidelines, restrictions, ctaMechanisms}, ta giữ thêm trường `distribution` trong platformFields.
 * - Production Agent: systemInstruction nhắc tới "khớp với spec định dạng trong hồ sơ nền tảng của kênh",
 *   đã được truyền đầy đủ qua format của mục (id, name, spec) trong <task>.
 */

export interface AgentContextProjectionRule {
  channelFields: string[] | 'all_non_empty' | 'none';
  platformFields: string[] | 'all_except_meta';
  upstreamProjections: Partial<Record<AgentId, {
    coreFields?: string[];
    platformFields?: string[];
    nestedPick?: Record<string, string[]>;
  }>>;
  maxWinningItems: number;
  taskFieldsDescription: string[];
}

export const CONTEXT_PROJECTION_CONFIG: Record<AgentId, AgentContextProjectionRule> = {
  research: {
    channelFields: [
      'niche',
      'audience',
      'tone',
      'competitors',
      'contentLanguage',
      'contentGenre',
      'contentGenreNotes',
      'resources',
      'goals90d'
    ],
    platformFields: ['name', 'formats', 'distribution'],
    upstreamProjections: {},
    maxWinningItems: 0,
    taskFieldsDescription: ['notes']
  },
  strategy: {
    channelFields: 'all_non_empty',
    // Trừ icon, channelTypes, lastCheckedAt, sources, needsVerification
    platformFields: 'all_except_meta',
    upstreamProjections: {
      research: {
        coreFields: ['niche_summary', 'audience_pain_points', 'content_angles'],
        platformFields: ['competitors', 'format_trends'],
        nestedPick: {
          content_angles: ['title', 'why_it_works', 'suggested_format_id'],
          competitors: ['name', 'gap']
        }
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['notes']
  },
  planner: {
    channelFields: [
      'niche',
      'audience',
      'tone',
      'contentGenre',
      'contentGenreNotes',
      'resources',
      'goals90d',
      'monetization'
    ],
    platformFields: ['formats'],
    upstreamProjections: {
      strategy: {
        coreFields: ['positioning', 'audience_persona', 'tone_guide', 'pillars'],
        platformFields: ['format_mix', 'roadmap'],
        nestedPick: {
          roadmap: ['goal', 'kpis']
        }
      },
      research: {
        coreFields: ['content_angles'],
        platformFields: ['format_trends'],
        nestedPick: {
          content_angles: ['title', 'suggested_format_id']
        }
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['notes']
  },
  script: {
    // Vá lỗ hổng ngữ cảnh: Script Agent luôn nhận định hướng gốc của kênh kể cả khi chưa chạy Strategy
    channelFields: [
      'niche',
      'audience',
      'tone',
      'contentLanguage',
      'contentGenre',
      'contentGenreNotes',
      'resources'
    ],
    platformFields: ['hookGuidelines', 'ctaMechanisms', 'restrictions'],
    upstreamProjections: {
      strategy: {
        coreFields: ['positioning', 'tone_guide', 'audience_persona'],
        platformFields: []
      }
    },
    maxWinningItems: 3,
    taskFieldsDescription: ['calendar_item', 'idea', 'pillar_detail', 'format_detail', 'notes']
  },
  packaging: {
    channelFields: ['niche', 'audience', 'tone', 'contentLanguage', 'contentGenre', 'contentGenreNotes'],
    // Giữ thêm `distribution` vì systemInstruction của packaging yêu cầu "phù hợp với cơ chế phân phối của nền tảng"
    platformFields: ['hookGuidelines', 'restrictions', 'ctaMechanisms', 'distribution'],
    upstreamProjections: {
      script: {
        coreFields: ['key_message', 'content_genre', 'script_mode'],
        platformFields: ['script', 'hooks', 'dialogue_lines']
      },
      strategy: {
        coreFields: ['tone_guide', 'positioning'],
        platformFields: []
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'notes']
  },
  production: {
    channelFields: ['niche', 'tone', 'contentGenre', 'contentGenreNotes', 'resources'],
    platformFields: ['restrictions'],
    upstreamProjections: {
      script: {
        coreFields: ['content_genre', 'script_mode'],
        platformFields: ['script', 'dialogue_lines', 'on_screen_captions']
      },
      packaging: {
        coreFields: [],
        platformFields: ['cover_text']
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'notes']
  },
  image_gen: {
    channelFields: ['niche', 'tone', 'contentLanguage', 'contentGenre', 'contentGenreNotes', 'resources'],
    platformFields: ['formats', 'restrictions'],
    upstreamProjections: {
      strategy: {
        coreFields: ['positioning', 'tone_guide'],
        platformFields: []
      },
      script: {
        coreFields: ['key_message', 'story_beats', 'evidence', 'content_genre', 'script_mode'],
        platformFields: ['script', 'dialogue_lines', 'on_screen_captions', 'format_id']
      },
      packaging: {
        coreFields: [],
        platformFields: ['cover_text']
      },
      production: {
        coreFields: [],
        platformFields: ['shot_list', 'on_screen_text', 'aspect_ratio_and_length']
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'safe_zone_spec', 'notes']
  },
  video_gen: {
    channelFields: ['tone', 'contentLanguage', 'contentGenre', 'contentGenreNotes', 'resources'],
    platformFields: ['formats', 'restrictions'],
    upstreamProjections: {
      script: {
        coreFields: ['key_message', 'content_genre', 'script_mode'],
        platformFields: ['script', 'dialogue_lines', 'voiceover_clean', 'on_screen_captions']
      },
      production: {
        coreFields: [],
        platformFields: ['shot_list', 'aspect_ratio_and_length', 'music_notes']
      },
      image_gen: {
        coreFields: ['visual_style_guide', 'character_consistency_notes', 'cast_sheet', 'scene_bible'],
        platformFields: ['scene_images'],
        nestedPick: {
          scene_images: [
            'scene',
            'shot_code',
            'is_scene_anchor',
            'camera_angle',
            'location_id',
            'characters_present',
            'overlay_text_vi',
            'text_position',
            'visual_goal',
            'composition_notes',
            'visual_frame_summary_en'
          ]
        }
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'production_mode', 'notes']
  },
  video_edit: {
    channelFields: ['tone', 'contentLanguage', 'contentGenre', 'contentGenreNotes', 'resources'],
    platformFields: ['formats', 'hookGuidelines', 'restrictions'],
    upstreamProjections: {
      script: {
        coreFields: ['key_message', 'content_genre', 'script_mode'],
        platformFields: ['dialogue_lines', 'on_screen_captions']
      },
      production: {
        coreFields: [],
        platformFields: ['shot_list', 'aspect_ratio_and_length', 'music_notes']
      },
      image_gen: {
        coreFields: ['visual_style_guide'],
        platformFields: ['aspect_ratio', 'scene_images'],
        nestedPick: {
          scene_images: ['scene', 'shot_code', 'camera_angle', 'overlay_text_vi', 'text_position', 'visual_goal']
        }
      },
      video_gen: {
        coreFields: ['pacing_plan', 'audio_direction'],
        platformFields: ['voiceover', 'background_music', 'scene_clips', 'assembly_notes'],
        nestedPick: {
          scene_clips: [
            'scene',
            'shot_code',
            'duration_sec',
            'camera_movement',
            'speech_mode',
            'speaker_code',
            'spoken_line_vi',
            'on_screen_caption_vi'
          ]
        }
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'production_mode', 'notes']
  },
  qa: {
    channelFields: ['niche', 'audience', 'tone', 'contentGenre', 'contentGenreNotes', 'resources'],
    platformFields: ['restrictions', 'hookGuidelines', 'ctaMechanisms'],
    upstreamProjections: {
      strategy: {
        coreFields: ['positioning', 'tone_guide'],
        platformFields: []
      },
      image_gen: {
        coreFields: ['visual_style_guide', 'character_consistency_notes', 'cast_sheet', 'scene_bible'],
        platformFields: ['aspect_ratio', 'cover_image', 'scene_images']
      },
      video_gen: {
        coreFields: ['pacing_plan', 'audio_direction'],
        platformFields: ['voiceover', 'background_music', 'scene_clips', 'assembly_notes']
      },
      video_edit: {
        coreFields: ['edit_strategy', 'audio_mastering_plan'],
        platformFields: ['master_specs', 'timeline_cuts', 'caption_styling']
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['review_package', 'pillar_detail', 'format_detail', 'notes']
  },
  post_publisher: {
    channelFields: [
      'niche',
      'audience',
      'tone',
      'contentLanguage',
      'contentGenre',
      'contentGenreNotes',
      'monetization'
    ],
    platformFields: ['name', 'hookGuidelines', 'ctaMechanisms', 'restrictions', 'distribution'],
    upstreamProjections: {
      strategy: {
        coreFields: ['tone_guide', 'positioning'],
        platformFields: []
      },
      script: {
        coreFields: ['key_message', 'content_genre', 'script_mode'],
        platformFields: ['hooks', 'script', 'dialogue_lines']
      },
      packaging: {
        coreFields: [],
        platformFields: [
          'caption_options',
          'cover_text',
          'hashtags_or_keywords',
          'pinned_or_first_comment',
          'discussion_question'
        ]
      },
      qa: {
        coreFields: [],
        platformFields: ['pass', 'scores', 'issues', 'required_fixes']
      }
    },
    maxWinningItems: 0,
    taskFieldsDescription: ['calendar_item', 'format_detail', 'platform_policy_spec', 'notes']
  },
  analytics: {
    channelFields: ['scaleConditions'],
    platformFields: ['keyMetrics'],
    upstreamProjections: {
      strategy: {
        coreFields: [],
        platformFields: ['roadmap'],
        nestedPick: {
          roadmap: ['kpis']
        }
      }
    },
    maxWinningItems: 3,
    taskFieldsDescription: ['current_period_metrics', 'previous_period_metrics', 'notes']
  },
  adapter: {
    channelFields: 'all_non_empty',
    platformFields: 'all_except_meta',
    upstreamProjections: {},
    maxWinningItems: 3,
    taskFieldsDescription: ['targetPlatformId', 'targetPlatformName', 'calendar_item', 'notes']
  }
};
