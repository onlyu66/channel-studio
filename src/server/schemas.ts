import { Schema, Type } from '@google/genai';
import { AgentId } from '../types/domain';

const sourceItemSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    url: { type: Type.STRING }
  },
  required: ['title', 'url']
};

export function getAgentResponseSchema(agentId: AgentId, mode: string = 'standard'): Schema | undefined {
  if (mode === 'ping') {
    return undefined;
  }
  if (mode === 'platform_profile_draft') {
    return {
      type: Type.OBJECT,
      properties: {
        core: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING }
          },
          required: ['summary']
        },
        platform: {
          type: Type.OBJECT,
          properties: {
            channelTypes: { type: Type.ARRAY, items: { type: Type.STRING } },
            formats: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  name: { type: Type.STRING },
                  spec: { type: Type.STRING }
                },
                required: ['id', 'name', 'spec']
              }
            },
            distribution: { type: Type.STRING },
            hookGuidelines: { type: Type.STRING },
            keyMetrics: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  label: { type: Type.STRING },
                  hint: { type: Type.STRING }
                },
                required: ['id', 'label', 'hint']
              }
            },
            restrictions: { type: Type.STRING },
            ctaMechanisms: { type: Type.STRING },
            monetization: { type: Type.STRING }
          },
          required: [
            'channelTypes',
            'formats',
            'distribution',
            'hookGuidelines',
            'keyMetrics',
            'restrictions',
            'ctaMechanisms',
            'monetization'
          ]
        },
        assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
        verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
        sources: { type: Type.ARRAY, items: sourceItemSchema }
      },
      required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
    };
  }

  switch (agentId) {
    case 'research':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              niche_summary: { type: Type.STRING },
              audience_pain_points: { type: Type.ARRAY, items: { type: Type.STRING } },
              content_angles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    why_it_works: { type: Type.STRING },
                    suggested_format_id: { type: Type.STRING }
                  },
                  required: ['title', 'why_it_works', 'suggested_format_id']
                }
              }
            },
            required: ['niche_summary', 'audience_pain_points', 'content_angles']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              competitors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    url: { type: Type.STRING },
                    format: { type: Type.STRING },
                    frequency: { type: Type.STRING },
                    what_works: { type: Type.STRING },
                    gap: { type: Type.STRING }
                  },
                  required: ['name', 'url', 'format', 'frequency', 'what_works', 'gap']
                }
              },
              format_trends: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ['competitors', 'format_trends']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
      };

    case 'strategy':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              audience_persona: { type: Type.STRING },
              positioning: { type: Type.STRING },
              name_options: { type: Type.ARRAY, items: { type: Type.STRING } },
              slogan: { type: Type.STRING },
              tone_guide: { type: Type.STRING },
              pillars: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    ratio: { type: Type.STRING },
                    description: { type: Type.STRING }
                  },
                  required: ['name', 'ratio', 'description']
                }
              }
            },
            required: ['audience_persona', 'positioning', 'name_options', 'slogan', 'tone_guide', 'pillars']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              profile_setup: {
                type: Type.OBJECT,
                properties: {
                  display_name: { type: Type.STRING },
                  bio: { type: Type.STRING },
                  avatar_cover_notes: { type: Type.STRING }
                },
                required: ['display_name', 'bio', 'avatar_cover_notes']
              },
              format_mix: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    format_id: { type: Type.STRING },
                    ratio: { type: Type.STRING }
                  },
                  required: ['format_id', 'ratio']
                }
              },
              roadmap: {
                type: Type.OBJECT,
                properties: {
                  d30: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ['metric_id', 'target']
                        }
                      }
                    },
                    required: ['goal', 'kpis']
                  },
                  d60: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ['metric_id', 'target']
                        }
                      }
                    },
                    required: ['goal', 'kpis']
                  },
                  d90: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ['metric_id', 'target']
                        }
                      }
                    },
                    required: ['goal', 'kpis']
                  }
                },
                required: ['d30', 'd60', 'd90']
              }
            },
            required: ['profile_setup', 'format_mix', 'roadmap']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'planner':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              ideas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    idea: { type: Type.STRING },
                    pillar: { type: Type.STRING },
                    goal: { type: Type.STRING, enum: ['tiếp cận', 'giữ chân', 'chuyển đổi'] },
                    content_genre: {
                      type: Type.STRING,
                      enum: [
                        'short_film_drama',
                        'tips_howto',
                        'storytelling_doc',
                        'product_review',
                        'vlog_lifestyle'
                      ]
                    }
                  },
                  required: ['id', 'idea', 'pillar', 'goal']
                }
              }
            },
            required: ['ideas']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              calendar: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.NUMBER },
                    idea_id: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    format_id: { type: Type.STRING },
                    content_genre: {
                      type: Type.STRING,
                      enum: [
                        'short_film_drama',
                        'tips_howto',
                        'storytelling_doc',
                        'product_review',
                        'vlog_lifestyle'
                      ]
                    }
                  },
                  required: ['day', 'idea_id', 'topic', 'format_id']
                }
              }
            },
            required: ['calendar']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'script':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              key_message: { type: Type.STRING },
              content_genre: {
                type: Type.STRING,
                enum: [
                  'short_film_drama',
                  'tips_howto',
                  'storytelling_doc',
                  'product_review',
                  'vlog_lifestyle',
                  'auto_from_profile'
                ]
              },
              script_mode: {
                type: Type.STRING,
                enum: ['dialogue_screenplay', 'narrator_voiceover', 'hybrid']
              },
              story_beats: { type: Type.ARRAY, items: { type: Type.STRING } },
              evidence: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ['key_message', 'content_genre', 'script_mode', 'story_beats', 'evidence']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
              script: {
                type: Type.OBJECT,
                properties: {
                  hook: { type: Type.STRING },
                  problem: { type: Type.STRING },
                  main: { type: Type.STRING },
                  climax: { type: Type.STRING },
                  cta: { type: Type.STRING }
                },
                required: ['hook', 'problem', 'main', 'climax', 'cta']
              },
              dialogue_lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_no: { type: Type.NUMBER },
                    speaker_code: { type: Type.STRING },
                    speaker_name: { type: Type.STRING },
                    emotion_tone: { type: Type.STRING },
                    stage_direction: { type: Type.STRING },
                    line_vi: { type: Type.STRING }
                  },
                  required: ['scene_no', 'speaker_code', 'speaker_name', 'line_vi']
                }
              },
              on_screen_captions: { type: Type.ARRAY, items: { type: Type.STRING } },
              voiceover_clean: { type: Type.STRING },
              format_id: { type: Type.STRING }
            },
            required: ['hooks', 'script', 'voiceover_clean', 'on_screen_captions', 'format_id']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'packaging':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              caption_options: { type: Type.ARRAY, items: { type: Type.STRING } },
              cover_text: { type: Type.STRING },
              hashtags_or_keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              pinned_or_first_comment: { type: Type.STRING },
              discussion_question: { type: Type.STRING },
              rationale: { type: Type.STRING }
            },
            required: [
              'caption_options',
              'cover_text',
              'hashtags_or_keywords',
              'pinned_or_first_comment',
              'discussion_question',
              'rationale'
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'production':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              shot_list: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.STRING },
                    visual: { type: Type.STRING },
                    audio_or_dialogue: { type: Type.STRING }
                  },
                  required: ['scene', 'visual', 'audio_or_dialogue']
                }
              },
              on_screen_text: { type: Type.ARRAY, items: { type: Type.STRING } },
              aspect_ratio_and_length: { type: Type.STRING },
              music_notes: { type: Type.STRING },
              tools: { type: Type.ARRAY, items: { type: Type.STRING } },
              checklist: { type: Type.ARRAY, items: { type: Type.STRING } },
              batch_plan: { type: Type.STRING }
            },
            required: [
              'shot_list',
              'on_screen_text',
              'aspect_ratio_and_length',
              'music_notes',
              'tools',
              'checklist',
              'batch_plan'
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'qa':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              scores: {
                type: Type.OBJECT,
                properties: {
                  positioning: { type: Type.NUMBER },
                  appeal: { type: Type.NUMBER },
                  honesty: { type: Type.NUMBER },
                  originality: { type: Type.NUMBER },
                  policy: { type: Type.NUMBER }
                },
                required: ['positioning', 'appeal', 'honesty', 'originality', 'policy']
              },
              total: { type: Type.NUMBER },
              pass: { type: Type.BOOLEAN },
              issues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    severity: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                    text: { type: Type.STRING }
                  },
                  required: ['severity', 'text']
                }
              },
              required_fixes: { type: Type.ARRAY, items: { type: Type.STRING } },
              agent_to_redo: {
                type: Type.STRING,
                enum: [
                  '',
                  'script',
                  'packaging',
                  'production',
                  'image_gen',
                  'video_gen',
                  'video_edit',
                  'strategy'
                ]
              }
            },
            required: ['scores', 'total', 'pass', 'issues', 'required_fixes', 'agent_to_redo']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'analytics':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              winning_patterns: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pattern: { type: Type.STRING },
                    evidence: { type: Type.STRING }
                  },
                  required: ['pattern', 'evidence']
                }
              }
            },
            required: ['winning_patterns']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              diagnosis: { type: Type.STRING },
              bottleneck: { type: Type.STRING },
              metric_findings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    metric_id: { type: Type.STRING },
                    note: { type: Type.STRING }
                  },
                  required: ['metric_id', 'note']
                }
              },
              top3_changes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    change: { type: Type.STRING },
                    hypothesis: { type: Type.STRING },
                    how_to_test: { type: Type.STRING }
                  },
                  required: ['change', 'hypothesis', 'how_to_test']
                }
              },
              scale_readiness: {
                type: Type.OBJECT,
                properties: {
                  ready: { type: Type.BOOLEAN },
                  reasons: { type: Type.ARRAY, items: { type: Type.STRING } },
                  missing: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ['ready', 'reasons', 'missing']
              }
            },
            required: ['diagnosis', 'bottleneck', 'metric_findings', 'top3_changes', 'scale_readiness']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'adapter':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              kept_core: {
                type: Type.OBJECT,
                properties: {
                  key_message: { type: Type.STRING },
                  evidence: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ['key_message', 'evidence']
              }
            },
            required: ['kept_core']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              adapted_content: {
                type: Type.OBJECT,
                properties: {
                  hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  script: {
                    type: Type.OBJECT,
                    properties: {
                      hook: { type: Type.STRING },
                      problem: { type: Type.STRING },
                      main: { type: Type.STRING },
                      climax: { type: Type.STRING },
                      cta: { type: Type.STRING }
                    },
                    required: ['hook', 'problem', 'main', 'climax', 'cta']
                  },
                  on_screen_captions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  caption_options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hashtags_or_keywords: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
              },
              handoff_package: {
                type: Type.OBJECT,
                properties: {
                  persona: { type: Type.STRING },
                  positioning: { type: Type.STRING },
                  pillars: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hook_library: { type: Type.ARRAY, items: { type: Type.STRING } },
                  adjustments_needed: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
              },
              plan30: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.NUMBER },
                    idea: { type: Type.STRING },
                    format_id: { type: Type.STRING },
                    source_win_id: { type: Type.STRING }
                  },
                  required: ['day', 'idea', 'format_id']
                }
              },
              audience_bridge: { type: Type.STRING },
              changes_table: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    kept: { type: Type.STRING },
                    changed: { type: Type.STRING },
                    reason: { type: Type.STRING }
                  },
                  required: ['kept', 'changed', 'reason']
                }
              },
              hypothesis: { type: Type.STRING },
              missing_profile_info: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ['changes_table', 'hypothesis', 'missing_profile_info']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
      };

    case 'image_gen':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              visual_style_guide: { type: Type.STRING },
              character_consistency_notes: { type: Type.STRING },
              cast_sheet: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    code: { type: Type.STRING },
                    name: { type: Type.STRING },
                    role_vi: { type: Type.STRING },
                    visual_dna_vi: { type: Type.STRING },
                    visual_dna_en: { type: Type.STRING },
                    default_outfit_en: { type: Type.STRING },
                    signature_props_en: { type: Type.STRING }
                  },
                  required: ['code', 'name', 'role_vi', 'visual_dna_vi', 'visual_dna_en', 'default_outfit_en']
                }
              },
              scene_bible: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name_vi: { type: Type.STRING },
                    setting_dna_en: { type: Type.STRING },
                    lighting_time_en: { type: Type.STRING },
                    key_props_en: { type: Type.STRING },
                    color_palette_en: { type: Type.STRING }
                  },
                  required: ['id', 'name_vi', 'setting_dna_en', 'lighting_time_en']
                }
              }
            },
            required: ['visual_style_guide', 'character_consistency_notes', 'cast_sheet', 'scene_bible']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              aspect_ratio: { type: Type.STRING, enum: ['9:16', '16:9', '1:1', '4:5'] },
              cover_image: {
                type: Type.OBJECT,
                properties: {
                  base_prompt_en: { type: Type.STRING },
                  overlay_text_vi: { type: Type.STRING },
                  text_position: { type: Type.STRING, enum: ['top_safe', 'center', 'bottom_safe'] },
                  composition_notes: { type: Type.STRING },
                  characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                  location_id: { type: Type.STRING }
                },
                required: [
                  'base_prompt_en',
                  'overlay_text_vi',
                  'text_position',
                  'composition_notes'
                ]
              },
              scene_images: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    is_scene_anchor: { type: Type.BOOLEAN },
                    camera_angle: {
                      type: Type.STRING,
                      enum: [
                        'establishing_wide',
                        'medium_two_shot',
                        'over_the_shoulder',
                        'closeup_reaction',
                        'reverse_shot',
                        'low_angle',
                        'high_angle',
                        'insert_detail'
                      ]
                    },
                    location_id: { type: Type.STRING },
                    characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                    spatial_blocking: { type: Type.STRING },
                    base_prompt_en: { type: Type.STRING },
                    overlay_text_vi: { type: Type.STRING },
                    text_position: { type: Type.STRING, enum: ['top_safe', 'center', 'bottom_safe'] },
                    visual_goal: { type: Type.STRING }
                  },
                  required: [
                    'scene',
                    'shot_code',
                    'is_scene_anchor',
                    'camera_angle',
                    'location_id',
                    'characters_present',
                    'base_prompt_en',
                    'overlay_text_vi',
                    'text_position',
                    'visual_goal'
                  ]
                }
              }
            },
            required: ['aspect_ratio', 'cover_image', 'scene_images']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'video_gen':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              pacing_plan: { type: Type.STRING },
              audio_direction: { type: Type.STRING }
            },
            required: ['pacing_plan', 'audio_direction']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              voiceover: {
                type: Type.OBJECT,
                properties: {
                  voice_preset: {
                    type: Type.STRING,
                    enum: ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede']
                  },
                  speaking_style_prompt: { type: Type.STRING },
                  clean_text_vi: { type: Type.STRING },
                  estimated_duration_sec: { type: Type.NUMBER }
                },
                required: [
                  'voice_preset',
                  'speaking_style_prompt',
                  'clean_text_vi',
                  'estimated_duration_sec'
                ]
              },
              background_music: {
                type: Type.OBJECT,
                properties: {
                  lyria_prompt_en: { type: Type.STRING },
                  bpm: { type: Type.NUMBER },
                  mood: { type: Type.STRING },
                  ducking_gain: { type: Type.NUMBER }
                },
                required: ['lyria_prompt_en', 'bpm', 'mood', 'ducking_gain']
              },
              scene_clips: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    location_id: { type: Type.STRING },
                    characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                    duration_sec: { type: Type.NUMBER },
                    camera_movement: { type: Type.STRING },
                    motion_prompt_en: { type: Type.STRING },
                    speech_mode: {
                      type: Type.STRING,
                      enum: ['on_camera_lipsync', 'off_camera_voiceover', 'silent']
                    },
                    speaker_code: { type: Type.STRING },
                    delivery_tone_en: { type: Type.STRING },
                    spoken_line_vi: { type: Type.STRING },
                    on_screen_caption_vi: { type: Type.STRING }
                  },
                  required: [
                    'scene',
                    'shot_code',
                    'characters_present',
                    'duration_sec',
                    'camera_movement',
                    'motion_prompt_en',
                    'speech_mode',
                    'speaker_code',
                    'delivery_tone_en',
                    'spoken_line_vi',
                    'on_screen_caption_vi'
                  ]
                }
              },
              assembly_notes: { type: Type.STRING }
            },
            required: ['voiceover', 'background_music', 'scene_clips', 'assembly_notes']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'video_edit':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              edit_strategy: { type: Type.STRING },
              audio_mastering_plan: { type: Type.STRING }
            },
            required: ['edit_strategy', 'audio_mastering_plan']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              master_specs: {
                type: Type.OBJECT,
                properties: {
                  aspect_ratio: { type: Type.STRING },
                  target_fps: { type: Type.NUMBER },
                  resolution_preset: { type: Type.STRING },
                  estimated_final_duration_sec: { type: Type.NUMBER },
                  silence_trim_ms: { type: Type.NUMBER }
                },
                required: [
                  'aspect_ratio',
                  'target_fps',
                  'resolution_preset',
                  'estimated_final_duration_sec',
                  'silence_trim_ms'
                ]
              },
              timeline_cuts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    start_sec: { type: Type.NUMBER },
                    end_sec: { type: Type.NUMBER },
                    duration_sec: { type: Type.NUMBER },
                    visual_source_preference: {
                      type: Type.STRING,
                      enum: ['video_first', 'image_ken_burns']
                    },
                    camera_effect: {
                      type: Type.STRING,
                      enum: ['none', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right']
                    },
                    zoom_intensity: { type: Type.NUMBER },
                    transition_in: {
                      type: Type.STRING,
                      enum: ['cut', 'crossfade', 'dip_to_black', 'whip_pan']
                    },
                    transition_duration_sec: { type: Type.NUMBER },
                    overlay_caption_vi: { type: Type.STRING },
                    caption_position: {
                      type: Type.STRING,
                      enum: ['top_safe', 'center', 'bottom_safe']
                    },
                    sfx_cue: {
                      type: Type.STRING,
                      enum: ['whoosh_soft', 'riser', 'pop', 'none']
                    }
                  },
                  required: [
                    'scene',
                    'shot_code',
                    'start_sec',
                    'end_sec',
                    'duration_sec',
                    'visual_source_preference',
                    'camera_effect',
                    'zoom_intensity',
                    'transition_in',
                    'transition_duration_sec',
                    'overlay_caption_vi',
                    'caption_position',
                    'sfx_cue'
                  ]
                }
              },
              caption_styling: {
                type: Type.OBJECT,
                properties: {
                  font_family: { type: Type.STRING },
                  font_weight: { type: Type.STRING },
                  text_color: { type: Type.STRING },
                  stroke_color: { type: Type.STRING },
                  background_scrim_opacity: { type: Type.NUMBER },
                  highlight_keywords_vi: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: [
                  'font_family',
                  'font_weight',
                  'text_color',
                  'stroke_color',
                  'background_scrim_opacity',
                  'highlight_keywords_vi'
                ]
              },
              nle_export_notes: { type: Type.STRING }
            },
            required: ['master_specs', 'timeline_cuts', 'caption_styling', 'nle_export_notes']
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'post_publisher':
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              publish_summary: { type: Type.STRING },
              cross_post_notes: { type: Type.STRING }
            },
            required: ['publish_summary', 'cross_post_notes']
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              final_title_or_hook: { type: Type.STRING },
              final_caption: { type: Type.STRING },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              first_comment: { type: Type.STRING },
              best_posting_window: { type: Type.STRING },
              pre_publish_checks: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: [
              'final_title_or_hook',
              'final_caption',
              'hashtags',
              'first_comment',
              'best_posting_window',
              'pre_publish_checks'
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    default:
      return undefined;
  }
}

