import type { AgentId } from '../types/domain';

export type JsonSchemaNodeType = 'OBJECT' | 'ARRAY' | 'STRING' | 'NUMBER' | 'BOOLEAN';

export interface AgentJsonSchemaNode {
  type: JsonSchemaNodeType;
  description?: string;
  enum?: readonly string[];
  required?: readonly string[];
  properties?: Record<string, AgentJsonSchemaNode>;
  items?: AgentJsonSchemaNode;
  /** Giá trị mẫu gợi ý chỉ phục vụ client khi sinh khung JSON (bị lược bỏ khi gửi sang Gemini SDK) */
  sampleValue?: unknown;
}

const sourceItemSchema: AgentJsonSchemaNode = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', sampleValue: 'Nguồn tham khảo chính thức' },
    url: { type: 'STRING', sampleValue: 'https://example.com' }
  },
  required: ['title', 'url']
};

/**
 * Nguồn chân lý duy nhất mô tả lược đồ đầu ra cho toàn bộ 13 Agent (và chế độ platform_profile_draft).
 * Không import `@google/genai` để dùng an toàn ở cả Server (Gemini responseSchema) lẫn Client
 * (validate sâu theo field-path và sinh JSON mẫu cho Import JSON).
 */
export function getAgentOutputSchemaDescriptor(
  agentId: AgentId,
  mode: string = 'standard'
): AgentJsonSchemaNode | undefined {
  if (mode === 'ping') {
    return undefined;
  }

  if (mode === 'platform_profile_draft') {
    return {
      type: 'OBJECT',
      properties: {
        core: {
          type: 'OBJECT',
          properties: {
            summary: { type: 'STRING', sampleValue: 'Tóm tắt đặc trưng cốt lõi của nền tảng' }
          },
          required: ['summary']
        },
        platform: {
          type: 'OBJECT',
          properties: {
            channelTypes: {
              type: 'ARRAY',
              items: { type: 'STRING', sampleValue: 'Kênh chuyên gia / giáo dục' }
            },
            formats: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  id: { type: 'STRING', sampleValue: 'short_vertical' },
                  name: { type: 'STRING', sampleValue: 'Video ngắn dọc 9:16' },
                  spec: { type: 'STRING', sampleValue: '9:16, 30–60 giây, phụ đề rõ trên di động' }
                },
                required: ['id', 'name', 'spec']
              }
            },
            distribution: { type: 'STRING', sampleValue: 'Ưu tiên giữ chân 3 giây đầu và tỷ lệ xem hết' },
            hookGuidelines: { type: 'STRING', sampleValue: 'Đưa xung đột hoặc lợi ích chính trong 2 giây đầu' },
            keyMetrics: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  id: { type: 'STRING', sampleValue: 'avg_watch_pct' },
                  label: { type: 'STRING', sampleValue: 'Tỷ lệ xem trung bình (%)' },
                  hint: { type: 'STRING', sampleValue: 'Đo độ cuốn của nhịp kể chuyện' }
                },
                required: ['id', 'label', 'hint']
              }
            },
            restrictions: { type: 'STRING', sampleValue: 'Không watermark nền tảng khác, không câu tương tác thô' },
            ctaMechanisms: { type: 'STRING', sampleValue: 'Đặt câu hỏi thảo luận tự nhiên ở bình luận ghim' },
            monetization: { type: 'STRING', sampleValue: 'Affiliate, booking nhãn hàng, sản phẩm số' }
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
        assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
        verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
        sources: { type: 'ARRAY', items: sourceItemSchema }
      },
      required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
    };
  }

  switch (agentId) {
    case 'research':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              niche_summary: {
                type: 'STRING',
                sampleValue: 'Tổng quan bức tranh ngách và nhu cầu nội dung nổi bật của khán giả mục tiêu.'
              },
              audience_pain_points: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Khán giả gặp khó khăn cụ thể cần giải pháp thực tế' }
              },
              content_angles: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    title: { type: 'STRING', sampleValue: 'Góc tiếp cận #1 đánh trúng nỗi đau phổ biến' },
                    why_it_works: { type: 'STRING', sampleValue: 'Chạm đúng trải nghiệm thực tế và dễ tạo đồng cảm' },
                    suggested_format_id: { type: 'STRING', sampleValue: 'short_vertical' }
                  },
                  required: ['title', 'why_it_works', 'suggested_format_id']
                }
              }
            },
            required: ['niche_summary', 'audience_pain_points', 'content_angles']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              competitors: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING', sampleValue: 'Kênh tham chiếu A' },
                    url: { type: 'STRING', sampleValue: 'https://example.com/channel-a' },
                    format: { type: 'STRING', sampleValue: 'Video ngắn 45–60s' },
                    frequency: { type: 'STRING', sampleValue: '4 video/tuần' },
                    what_works: { type: 'STRING', sampleValue: 'Mở đầu nhanh, tình huống đời thường gần gũi' },
                    gap: { type: 'STRING', sampleValue: 'Thiếu chiều sâu giải thích và tính hệ thống theo series' }
                  },
                  required: ['name', 'url', 'format', 'frequency', 'what_works', 'gap']
                }
              },
              format_trends: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Kể chuyện tình huống thực tế 45–60 giây kèm phụ đề nổi bật' }
              }
            },
            required: ['competitors', 'format_trends']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
      };

    case 'strategy':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              audience_persona: { type: 'STRING', sampleValue: 'Nhân viên văn phòng 24–35 tuổi cần giải pháp ngắn gọn, áp dụng ngay' },
              positioning: { type: 'STRING', sampleValue: 'Kênh chia sẻ góc nhìn thực chiến, dễ hiểu, không lý thuyết suông' },
              name_options: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Tên kênh đề xuất 1' } },
              slogan: { type: 'STRING', sampleValue: 'Ngắn gọn — Thực tế — Áp dụng ngay' },
              tone_guide: { type: 'STRING', sampleValue: 'Gần gũi, thẳng thắn, nhịp gọn, tôn trọng người xem' },
              pillars: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING', sampleValue: 'Trụ cột 1: Tình huống & Giải pháp nhanh' },
                    ratio: { type: 'STRING', sampleValue: '50%' },
                    description: { type: 'STRING', sampleValue: 'Giải quyết các tình huống phổ biến hàng ngày của khán giả' }
                  },
                  required: ['name', 'ratio', 'description']
                }
              }
            },
            required: ['audience_persona', 'positioning', 'name_options', 'slogan', 'tone_guide', 'pillars']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              profile_setup: {
                type: 'OBJECT',
                properties: {
                  display_name: { type: 'STRING', sampleValue: 'Tên hiển thị kênh' },
                  bio: { type: 'STRING', sampleValue: 'Mô tả ngắn gọn giá trị kênh mang lại trong 2 dòng.' },
                  avatar_cover_notes: { type: 'STRING', sampleValue: 'Ảnh rõ mặt/biểu tượng tương phản cao, đồng bộ màu chủ đạo.' }
                },
                required: ['display_name', 'bio', 'avatar_cover_notes']
              },
              format_mix: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    format_id: { type: 'STRING', sampleValue: 'short_vertical' },
                    ratio: { type: 'STRING', sampleValue: '70%' }
                  },
                  required: ['format_id', 'ratio']
                }
              },
              roadmap: {
                type: 'OBJECT',
                properties: {
                  d30: {
                    type: 'OBJECT',
                    properties: {
                      goal: { type: 'STRING', sampleValue: 'Kiểm chứng 3 trụ cột và tìm định dạng thắng đầu tiên' },
                      kpis: {
                        type: 'ARRAY',
                        items: {
                          type: 'OBJECT',
                          properties: {
                            metric_id: { type: 'STRING', sampleValue: 'avg_watch_pct' },
                            target: { type: 'STRING', sampleValue: '>= 45%' }
                          },
                          required: ['metric_id', 'target']
                        }
                      }
                    },
                    required: ['goal', 'kpis']
                  },
                  d60: {
                    type: 'OBJECT',
                    properties: {
                      goal: { type: 'STRING', sampleValue: 'Nhân bản các chủ đề giữ chân tốt thành series cố định' },
                      kpis: {
                        type: 'ARRAY',
                        items: {
                          type: 'OBJECT',
                          properties: {
                            metric_id: { type: 'STRING', sampleValue: 'save_rate' },
                            target: { type: 'STRING', sampleValue: '>= 3%' }
                          },
                          required: ['metric_id', 'target']
                        }
                      }
                    },
                    required: ['goal', 'kpis']
                  },
                  d90: {
                    type: 'OBJECT',
                    properties: {
                      goal: { type: 'STRING', sampleValue: 'Chuẩn hóa quy trình sản xuất và mở rộng chuyển đổi' },
                      kpis: {
                        type: 'ARRAY',
                        items: {
                          type: 'OBJECT',
                          properties: {
                            metric_id: { type: 'STRING', sampleValue: 'followers_growth' },
                            target: { type: 'STRING', sampleValue: '+20%/tháng' }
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
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'planner':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              ideas: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    id: { type: 'STRING', sampleValue: 'IDEA_01' },
                    idea: { type: 'STRING', sampleValue: 'Tình huống mở đầu chuỗi nội dung ngày 1' },
                    pillar: { type: 'STRING', sampleValue: 'Trụ cột 1' },
                    goal: {
                      type: 'STRING',
                      enum: ['tiếp cận', 'giữ chân', 'chuyển đổi'],
                      sampleValue: 'tiếp cận'
                    },
                    content_genre: {
                      type: 'STRING',
                      enum: [
                        'short_film_drama',
                        'tips_howto',
                        'storytelling_doc',
                        'product_review',
                        'vlog_lifestyle'
                      ],
                      sampleValue: 'short_film_drama'
                    }
                  },
                  required: ['id', 'idea', 'pillar', 'goal']
                }
              }
            },
            required: ['ideas']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              calendar: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    day: { type: 'NUMBER', sampleValue: 1 },
                    idea_id: { type: 'STRING', sampleValue: 'IDEA_01' },
                    topic: { type: 'STRING', sampleValue: 'Chủ đề triển khai ngày 1' },
                    format_id: { type: 'STRING', sampleValue: 'short_vertical' },
                    content_genre: {
                      type: 'STRING',
                      enum: [
                        'short_film_drama',
                        'tips_howto',
                        'storytelling_doc',
                        'product_review',
                        'vlog_lifestyle'
                      ],
                      sampleValue: 'short_film_drama'
                    }
                  },
                  required: ['day', 'idea_id', 'topic', 'format_id']
                }
              }
            },
            required: ['calendar']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'script':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              key_message: { type: 'STRING', sampleValue: 'Thông điệp cốt lõi duy nhất của tập nội dung.' },
              content_genre: {
                type: 'STRING',
                enum: [
                  'short_film_drama',
                  'tips_howto',
                  'storytelling_doc',
                  'product_review',
                  'vlog_lifestyle',
                  'auto_from_profile'
                ],
                sampleValue: 'short_film_drama'
              },
              script_mode: {
                type: 'STRING',
                enum: ['dialogue_screenplay', 'narrator_voiceover', 'hybrid'],
                sampleValue: 'dialogue_screenplay'
              },
              story_beats: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Nhịp 1: Mở tình huống xung đột ngay giây đầu' }
              },
              evidence: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Chi tiết đời thực hoặc dẫn chứng trực quan' }
              }
            },
            required: ['key_message', 'content_genre', 'script_mode', 'story_beats', 'evidence']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              hooks: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Câu mở đầu hút sự chú ý trong 3 giây đầu' }
              },
              script: {
                type: 'OBJECT',
                properties: {
                  hook: { type: 'STRING', sampleValue: 'Mở đầu trực diện vào tình huống gây tò mò.' },
                  problem: { type: 'STRING', sampleValue: 'Đẩy cao mâu thuẫn hoặc vấn đề thực tế.' },
                  main: { type: 'STRING', sampleValue: 'Triển khai diễn biến chính rõ ràng, ngắn gọn.' },
                  climax: { type: 'STRING', sampleValue: 'Điểm bùng nổ cảm xúc hoặc cú ngoặt bất ngờ.' },
                  cta: { type: 'STRING', sampleValue: 'Lời kết tự nhiên khơi gợi người xem bình luận.' }
                },
                required: ['hook', 'problem', 'main', 'climax', 'cta']
              },
              dialogue_lines: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    scene_no: { type: 'NUMBER', sampleValue: 1 },
                    speaker_code: { type: 'STRING', sampleValue: 'CHAR_01' },
                    speaker_name: { type: 'STRING', sampleValue: 'Nhân vật chính' },
                    emotion_tone: { type: 'STRING', sampleValue: 'Bình tĩnh, hơi bất ngờ' },
                    stage_direction: { type: 'STRING', sampleValue: 'Ngẩng đầu nhìn thẳng đối phương' },
                    line_vi: { type: 'STRING', sampleValue: 'Lời thoại tiếng Việt tự nhiên của nhân vật ở cảnh 1.' }
                  },
                  required: ['scene_no', 'speaker_code', 'speaker_name', 'line_vi']
                }
              },
              on_screen_captions: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Phụ đề ngắn hiển thị trên màn hình' }
              },
              voiceover_clean: {
                type: 'STRING',
                sampleValue: 'Lời thoại tiếng Việt tự nhiên của nhân vật ở cảnh 1.'
              },
              format_id: { type: 'STRING', sampleValue: 'short_vertical' }
            },
            required: ['hooks', 'script', 'voiceover_clean', 'on_screen_captions', 'format_id']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'packaging':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              summary: { type: 'STRING', sampleValue: 'Tóm tắt định hướng đóng gói tiêu đề và mô tả.' }
            }
          },
          platform: {
            type: 'OBJECT',
            properties: {
              caption_options: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Phương án caption 1 ngắn gọn, đúng giọng kênh.' }
              },
              cover_text: { type: 'STRING', sampleValue: '3–6 chữ nổi bật trên ảnh bìa' },
              hashtags_or_keywords: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: '#chudekenh' }
              },
              pinned_or_first_comment: {
                type: 'STRING',
                sampleValue: 'Bình luận ghim mở đầu cuộc trò chuyện cùng khán giả.'
              },
              discussion_question: {
                type: 'STRING',
                sampleValue: 'Nếu là bạn trong tình huống này, bạn sẽ chọn cách nào?'
              },
              rationale: {
                type: 'STRING',
                sampleValue: 'Lý do chọn chữ bìa và mô tả giúp tăng tỷ lệ bấm xem và bình luận.'
              }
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
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'production':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              summary: { type: 'STRING', sampleValue: 'Tóm tắt phương án quay dựng và nhịp cảnh.' }
            }
          },
          platform: {
            type: 'OBJECT',
            properties: {
              shot_list: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    scene: { type: 'STRING', sampleValue: 'Cảnh 1 (0:00–0:05)' },
                    visual: { type: 'STRING', sampleValue: 'Trung cảnh nhân vật trong phòng khách ánh sáng ấm' },
                    audio_or_dialogue: { type: 'STRING', sampleValue: 'CHAR_01: Lời thoại mở đầu cảnh 1' }
                  },
                  required: ['scene', 'visual', 'audio_or_dialogue']
                }
              },
              on_screen_text: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Cảnh 1: Chữ tiêu đề đặt vùng an toàn phía trên' }
              },
              aspect_ratio_and_length: { type: 'STRING', sampleValue: '9:16 · 45 giây' },
              music_notes: { type: 'STRING', sampleValue: 'Nhạc nền nhẹ, giữ mức nền thấp để rõ giọng thoại' },
              tools: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'CapCut Desktop' } },
              checklist: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Kiểm tra phụ đề không bị che bởi UI nền tảng' } },
              batch_plan: { type: 'STRING', sampleValue: 'Gom quay 3 tập cùng bối cảnh trong 1 buổi.' }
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
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'qa':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              summary: { type: 'STRING', sampleValue: 'Tổng kết kiểm duyệt chất lượng toàn bộ gói sản xuất.' }
            }
          },
          platform: {
            type: 'OBJECT',
            properties: {
              scores: {
                type: 'OBJECT',
                properties: {
                  positioning: { type: 'NUMBER', sampleValue: 8.5 },
                  appeal: { type: 'NUMBER', sampleValue: 8.0 },
                  honesty: { type: 'NUMBER', sampleValue: 9.0 },
                  originality: { type: 'NUMBER', sampleValue: 8.0 },
                  policy: { type: 'NUMBER', sampleValue: 9.0 }
                },
                required: ['positioning', 'appeal', 'honesty', 'originality', 'policy']
              },
              total: { type: 'NUMBER', sampleValue: 8.5 },
              pass: { type: 'BOOLEAN', sampleValue: true },
              issues: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    severity: {
                      type: 'STRING',
                      enum: ['high', 'medium', 'low'],
                      sampleValue: 'low'
                    },
                    text: { type: 'STRING', sampleValue: 'Góp ý nhỏ giúp câu mở đầu gọn hơn.' }
                  },
                  required: ['severity', 'text']
                }
              },
              required_fixes: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Rút gọn câu hook xuống dưới 12 từ.' }
              },
              agent_to_redo: {
                type: 'STRING',
                enum: [
                  '',
                  'script',
                  'packaging',
                  'production',
                  'image_gen',
                  'video_gen',
                  'video_edit',
                  'strategy'
                ],
                sampleValue: ''
              }
            },
            required: ['scores', 'total', 'pass', 'issues', 'required_fixes', 'agent_to_redo']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'analytics':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              winning_patterns: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    pattern: { type: 'STRING', sampleValue: 'Mở đầu bằng câu thoại xung đột giữ chân vượt trội' },
                    evidence: { type: 'STRING', sampleValue: 'Tỷ lệ giữ chân 3 giây đầu đạt 68% so với trung bình 49%' }
                  },
                  required: ['pattern', 'evidence']
                }
              }
            },
            required: ['winning_patterns']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              diagnosis: { type: 'STRING', sampleValue: 'Kênh có độ giữ chân tốt ở phần đầu nhưng tụt ở nửa cuối video.' },
              bottleneck: { type: 'STRING', sampleValue: 'Nhịp chuyển sang cao trào chậm sau giây thứ 20.' },
              metric_findings: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    metric_id: { type: 'STRING', sampleValue: 'avg_watch_pct' },
                    note: { type: 'STRING', sampleValue: 'Ổn định 52%, cần tăng nhịp hình ảnh giữa video.' }
                  },
                  required: ['metric_id', 'note']
                }
              },
              top3_changes: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    change: { type: 'STRING', sampleValue: 'Chèn góc máy cận biểu cảm ở giây thứ 15' },
                    hypothesis: { type: 'STRING', sampleValue: 'Thay đổi cỡ cảnh giúp giữ sự chú ý qua đoạn giữa' },
                    how_to_test: { type: 'STRING', sampleValue: 'Thử nghiệm trên 4 video kế tiếp và so sánh retention tại 50%' }
                  },
                  required: ['change', 'hypothesis', 'how_to_test']
                }
              },
              scale_readiness: {
                type: 'OBJECT',
                properties: {
                  ready: { type: 'BOOLEAN', sampleValue: false },
                  reasons: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Đã tìm thấy 1 định dạng giữ chân tốt' } },
                  missing: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Cần thêm 2 tuần dữ liệu ổn định trước khi mở rộng' } }
                },
                required: ['ready', 'reasons', 'missing']
              }
            },
            required: ['diagnosis', 'bottleneck', 'metric_findings', 'top3_changes', 'scale_readiness']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'adapter':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              kept_core: {
                type: 'OBJECT',
                properties: {
                  key_message: { type: 'STRING', sampleValue: 'Thông điệp cốt lõi được bảo toàn từ nội dung nguồn.' },
                  evidence: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Bằng chứng / chi tiết cốt lõi giữ nguyên' } }
                },
                required: ['key_message', 'evidence']
              }
            },
            required: ['kept_core']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              adapted_content: {
                type: 'OBJECT',
                properties: {
                  hooks: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Hook viết lại phù hợp nền tảng đích' } },
                  script: {
                    type: 'OBJECT',
                    properties: {
                      hook: { type: 'STRING', sampleValue: 'Mở đầu cho nền tảng đích' },
                      problem: { type: 'STRING', sampleValue: 'Vấn đề cho nền tảng đích' },
                      main: { type: 'STRING', sampleValue: 'Nội dung chính cho nền tảng đích' },
                      climax: { type: 'STRING', sampleValue: 'Cao trào cho nền tảng đích' },
                      cta: { type: 'STRING', sampleValue: 'CTA chuẩn chính sách nền tảng đích' }
                    },
                    required: ['hook', 'problem', 'main', 'climax', 'cta']
                  },
                  on_screen_captions: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Phụ đề ngắn trên nền tảng đích' } },
                  caption_options: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Mô tả bài đăng phù hợp nền tảng đích' } },
                  hashtags_or_keywords: { type: 'ARRAY', items: { type: 'STRING', sampleValue: '#tukhoa' } }
                }
              },
              handoff_package: {
                type: 'OBJECT',
                properties: {
                  persona: { type: 'STRING', sampleValue: 'Chân dung khán giả trên nền tảng đích' },
                  positioning: { type: 'STRING', sampleValue: 'Định vị kênh trên nền tảng đích' },
                  pillars: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Trụ cột nội dung chính' } },
                  hook_library: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Mẫu câu mở đầu hiệu quả' } },
                  adjustments_needed: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'Điều chỉnh tỷ lệ khung hình & thời lượng' } }
                }
              },
              plan30: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    day: { type: 'NUMBER', sampleValue: 1 },
                    idea: { type: 'STRING', sampleValue: 'Ý tưởng chuyển thể ngày 1 từ bài thắng' },
                    format_id: { type: 'STRING', sampleValue: 'short_vertical' },
                    source_win_id: { type: 'STRING', sampleValue: 'WIN_01' }
                  },
                  required: ['day', 'idea', 'format_id']
                }
              },
              audience_bridge: {
                type: 'STRING',
                sampleValue: 'Cách giới thiệu kênh mới tự nhiên, tuân thủ chính sách nền tảng.'
              },
              changes_table: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    kept: { type: 'STRING', sampleValue: 'Thông điệp chính và tuyến nhân vật' },
                    changed: { type: 'STRING', sampleValue: 'Nhịp mở đầu và độ dài phụ đề' },
                    reason: { type: 'STRING', sampleValue: 'Phù hợp hành vi lướt nhanh của nền tảng đích' }
                  },
                  required: ['kept', 'changed', 'reason']
                }
              },
              hypothesis: {
                type: 'STRING',
                sampleValue: 'Giữ thông điệp lõi và tối ưu hook theo nền tảng đích sẽ duy trì tỷ lệ giữ chân > 45%.'
              },
              missing_profile_info: {
                type: 'ARRAY',
                items: { type: 'STRING' }
              }
            },
            required: ['changes_table', 'hypothesis', 'missing_profile_info']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next', 'sources']
      };

    case 'image_gen':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              visual_style_guide: {
                type: 'STRING',
                sampleValue: 'Cinematic natural lighting, warm indoor tones, 35mm shallow depth of field'
              },
              character_consistency_notes: {
                type: 'STRING',
                sampleValue: 'Giữ nguyên khuôn mặt, kiểu tóc và trang phục theo mã CHAR_01 xuyên suốt các cảnh.'
              },
              cast_sheet: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    code: { type: 'STRING', sampleValue: 'CHAR_01' },
                    name: { type: 'STRING', sampleValue: 'Nhân vật 1' },
                    role_vi: { type: 'STRING', sampleValue: 'Nhân vật chính' },
                    visual_dna_vi: { type: 'STRING', sampleValue: 'Nữ 28 tuổi, tóc ngang vai gọn gàng, gương mặt hiền.' },
                    visual_dna_en: { type: 'STRING', sampleValue: '28-year-old Vietnamese woman, neat shoulder-length dark hair, natural warm skin tone' },
                    default_outfit_en: { type: 'STRING', sampleValue: 'cream linen shirt and beige trousers' },
                    signature_props_en: { type: 'STRING', sampleValue: 'minimalist wristwatch' }
                  },
                  required: ['code', 'name', 'role_vi', 'visual_dna_vi', 'visual_dna_en', 'default_outfit_en']
                }
              },
              scene_bible: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    id: { type: 'STRING', sampleValue: 'LOC_01' },
                    name_vi: { type: 'STRING', sampleValue: 'Phòng khách gia đình' },
                    setting_dna_en: { type: 'STRING', sampleValue: 'cozy modern Vietnamese apartment living room with wooden dining table' },
                    lighting_time_en: { type: 'STRING', sampleValue: 'warm late afternoon daylight through window' },
                    key_props_en: { type: 'STRING', sampleValue: 'ceramic teapot, wooden chairs' },
                    color_palette_en: { type: 'STRING', sampleValue: 'warm beige, oak brown, soft amber' }
                  },
                  required: ['id', 'name_vi', 'setting_dna_en', 'lighting_time_en']
                }
              }
            },
            required: ['visual_style_guide', 'character_consistency_notes', 'cast_sheet', 'scene_bible']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              aspect_ratio: {
                type: 'STRING',
                enum: ['9:16', '16:9', '1:1', '4:5'],
                sampleValue: '9:16'
              },
              cover_image: {
                type: 'OBJECT',
                properties: {
                  base_prompt_en: {
                    type: 'STRING',
                    sampleValue: 'Medium close-up of CHAR_01 in LOC_01 with expressive look, cinematic warm lighting, clean composition, no text'
                  },
                  overlay_text_vi: { type: 'STRING', sampleValue: 'Tiêu đề ngắn trên ảnh bìa' },
                  text_position: {
                    type: 'STRING',
                    enum: ['top_safe', 'center', 'bottom_safe'],
                    sampleValue: 'top_safe'
                  },
                  composition_notes: { type: 'STRING', sampleValue: 'Chừa khoảng thoáng phía trên để đặt chữ tiếng Việt rõ ràng.' },
                  characters_present: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'CHAR_01' } },
                  location_id: { type: 'STRING', sampleValue: 'LOC_01' }
                },
                required: [
                  'base_prompt_en',
                  'overlay_text_vi',
                  'text_position',
                  'composition_notes'
                ]
              },
              scene_images: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    scene: { type: 'NUMBER', sampleValue: 1 },
                    shot_code: { type: 'STRING', sampleValue: '1A' },
                    is_scene_anchor: { type: 'BOOLEAN', sampleValue: true },
                    camera_angle: {
                      type: 'STRING',
                      enum: [
                        'establishing_wide',
                        'medium_shot',
                        'medium_closeup',
                        'medium_two_shot',
                        'over_the_shoulder',
                        'closeup_reaction',
                        'reverse_shot',
                        'low_angle',
                        'high_angle',
                        'insert_detail'
                      ],
                      sampleValue: 'establishing_wide'
                    },
                    location_id: { type: 'STRING', sampleValue: 'LOC_01' },
                    characters_present: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'CHAR_01' } },
                    spatial_blocking: { type: 'STRING', sampleValue: 'CHAR_01 positioned center-left facing right across the wooden table' },
                    base_prompt_en: {
                      type: 'STRING',
                      sampleValue: 'Establishing wide shot of CHAR_01 seated at the wooden table in LOC_01, warm afternoon light, realistic 35mm cinema still, no text'
                    },
                    overlay_text_vi: { type: 'STRING', sampleValue: 'Phụ đề ngắn cảnh 1' },
                    text_position: {
                      type: 'STRING',
                      enum: ['top_safe', 'center', 'bottom_safe'],
                      sampleValue: 'bottom_safe'
                    },
                    visual_goal: { type: 'STRING', sampleValue: 'Thiết lập không gian và cảm xúc mở đầu của cảnh 1.' }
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
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'video_gen':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              pacing_plan: { type: 'STRING', sampleValue: 'Nhịp dựng 5–6 giây mỗi cảnh, giữ liền mạch ánh mắt và chuyển động.' },
              audio_direction: { type: 'STRING', sampleValue: 'Giọng thoại tự nhiên rõ chữ, nhạc nền êm dưới -18dB.' }
            },
            required: ['pacing_plan', 'audio_direction']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              voiceover: {
                type: 'OBJECT',
                properties: {
                  voice_preset: {
                    type: 'STRING',
                    enum: ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'],
                    sampleValue: 'Kore'
                  },
                  speaking_style_prompt: { type: 'STRING', sampleValue: 'Giọng tự nhiên, ngắt nghỉ vừa phải, truyền cảm.' },
                  clean_text_vi: { type: 'STRING', sampleValue: 'Lời thoại tiếng Việt tự nhiên của nhân vật ở cảnh 1.' },
                  estimated_duration_sec: { type: 'NUMBER', sampleValue: 6 }
                },
                required: [
                  'voice_preset',
                  'speaking_style_prompt',
                  'clean_text_vi',
                  'estimated_duration_sec'
                ]
              },
              background_music: {
                type: 'OBJECT',
                properties: {
                  lyria_prompt_en: { type: 'STRING', sampleValue: 'warm minimal acoustic piano ambient underscore, gentle cinematic mood, no vocals' },
                  bpm: { type: 'NUMBER', sampleValue: 92 },
                  mood: { type: 'STRING', sampleValue: 'ấm áp, lắng đọng' },
                  ducking_gain: { type: 'NUMBER', sampleValue: 0.18 }
                },
                required: ['lyria_prompt_en', 'bpm', 'mood', 'ducking_gain']
              },
              scene_clips: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    scene: { type: 'NUMBER', sampleValue: 1 },
                    shot_code: { type: 'STRING', sampleValue: '1A' },
                    location_id: { type: 'STRING', sampleValue: 'LOC_01' },
                    characters_present: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'CHAR_01' } },
                    duration_sec: { type: 'NUMBER', sampleValue: 6 },
                    camera_movement: { type: 'STRING', sampleValue: 'Slow gentle push-in' },
                    motion_prompt_en: {
                      type: 'STRING',
                      sampleValue: 'Slow subtle camera push-in on CHAR_01 speaking calmly at the table, natural facial expression and blinking, stable lighting'
                    },
                    speech_mode: {
                      type: 'STRING',
                      enum: ['on_camera_lipsync', 'off_camera_voiceover', 'silent'],
                      sampleValue: 'on_camera_lipsync'
                    },
                    speaker_code: { type: 'STRING', sampleValue: 'CHAR_01' },
                    delivery_tone_en: { type: 'STRING', sampleValue: 'calm and thoughtful' },
                    spoken_line_vi: { type: 'STRING', sampleValue: 'Lời thoại tiếng Việt tự nhiên của nhân vật ở cảnh 1.' },
                    on_screen_caption_vi: { type: 'STRING', sampleValue: 'Phụ đề ngắn cảnh 1' }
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
              assembly_notes: { type: 'STRING', sampleValue: 'Ghép nối mượt theo thứ tự cảnh 1A, giữ âm nền đồng đều.' }
            },
            required: ['voiceover', 'background_music', 'scene_clips', 'assembly_notes']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'video_edit':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              edit_strategy: { type: 'STRING', sampleValue: 'Cắt gọn khoảng lặng, bám chặt nhịp lời thoại và cảm xúc.' },
              audio_mastering_plan: { type: 'STRING', sampleValue: 'Chuẩn hóa thoại -14 LUFS, ducking nhạc nền khi có tiếng nói.' }
            },
            required: ['edit_strategy', 'audio_mastering_plan']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              master_specs: {
                type: 'OBJECT',
                properties: {
                  aspect_ratio: { type: 'STRING', sampleValue: '9:16' },
                  target_fps: { type: 'NUMBER', sampleValue: 30 },
                  resolution_preset: { type: 'STRING', sampleValue: '1080x1920' },
                  estimated_final_duration_sec: { type: 'NUMBER', sampleValue: 6 },
                  silence_trim_ms: { type: 'NUMBER', sampleValue: 200 }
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
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    scene: { type: 'NUMBER', sampleValue: 1 },
                    shot_code: { type: 'STRING', sampleValue: '1A' },
                    start_sec: { type: 'NUMBER', sampleValue: 0 },
                    end_sec: { type: 'NUMBER', sampleValue: 6 },
                    duration_sec: { type: 'NUMBER', sampleValue: 6 },
                    visual_source_preference: {
                      type: 'STRING',
                      enum: ['video_first', 'image_ken_burns'],
                      sampleValue: 'video_first'
                    },
                    camera_effect: {
                      type: 'STRING',
                      enum: ['none', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right'],
                      sampleValue: 'zoom_in'
                    },
                    zoom_intensity: { type: 'NUMBER', sampleValue: 1.06 },
                    transition_in: {
                      type: 'STRING',
                      enum: ['cut', 'crossfade', 'dip_to_black', 'whip_pan'],
                      sampleValue: 'cut'
                    },
                    transition_duration_sec: { type: 'NUMBER', sampleValue: 0 },
                    overlay_caption_vi: { type: 'STRING', sampleValue: 'Phụ đề ngắn cảnh 1' },
                    caption_position: {
                      type: 'STRING',
                      enum: ['top_safe', 'center', 'bottom_safe'],
                      sampleValue: 'bottom_safe'
                    },
                    sfx_cue: {
                      type: 'STRING',
                      enum: ['whoosh_soft', 'riser', 'pop', 'impact', 'none'],
                      sampleValue: 'none'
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
                type: 'OBJECT',
                properties: {
                  font_family: { type: 'STRING', sampleValue: 'Be Vietnam Pro' },
                  font_weight: { type: 'STRING', sampleValue: '700' },
                  text_color: { type: 'STRING', sampleValue: '#FFFFFF' },
                  stroke_color: { type: 'STRING', sampleValue: '#0F172A' },
                  background_scrim_opacity: { type: 'NUMBER', sampleValue: 0.6 },
                  highlight_keywords_vi: { type: 'ARRAY', items: { type: 'STRING', sampleValue: 'từ khóa nổi bật' } }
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
              nle_export_notes: {
                type: 'STRING',
                sampleValue: 'Nhập timeline kèm thư mục media và phụ đề .SRT vào CapCut Desktop / Premiere Pro.'
              }
            },
            required: ['master_specs', 'timeline_cuts', 'caption_styling', 'nle_export_notes']
          },
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    case 'post_publisher':
      return {
        type: 'OBJECT',
        properties: {
          core: {
            type: 'OBJECT',
            properties: {
              publish_summary: { type: 'STRING', sampleValue: 'Đã chốt phương án đăng tối ưu theo góp ý QA.' },
              cross_post_notes: { type: 'STRING', sampleValue: 'Khi đăng chéo cần lược bớt hashtag thừa và đổi CTA.' }
            },
            required: ['publish_summary', 'cross_post_notes']
          },
          platform: {
            type: 'OBJECT',
            properties: {
              final_title_or_hook: { type: 'STRING', sampleValue: 'Tiêu đề chốt gọn trong 1 dòng trước nút Xem thêm' },
              final_caption: { type: 'STRING', sampleValue: 'Nội dung bài đăng hoàn chỉnh, ngắt đoạn thoáng dễ đọc trên điện thoại.' },
              hashtags: { type: 'ARRAY', items: { type: 'STRING', sampleValue: '#chudekenh' } },
              first_comment: { type: 'STRING', sampleValue: 'Bình luận đầu tiên dẫn dắt thảo luận tự nhiên.' },
              best_posting_window: { type: 'STRING', sampleValue: '19:30–21:00 tối' },
              pre_publish_checks: {
                type: 'ARRAY',
                items: { type: 'STRING', sampleValue: 'Kiểm tra âm lượng thoại và ảnh bìa hiển thị đúng vùng an toàn.' }
              }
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
          assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_next: { type: 'ARRAY', items: { type: 'STRING' } },
          sources: { type: 'ARRAY', items: sourceItemSchema }
        },
        required: ['core', 'platform', 'assumptions', 'verify_next']
      };

    default:
      return undefined;
  }
}
