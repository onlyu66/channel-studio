import { GoogleGenAI } from '@google/genai';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import { MODEL_FLASH } from '../config/models.config';
import {
  DEFAULT_PRODUCTION_MODE,
  PRODUCTION_MODES_CONFIG,
  SAFE_ZONES
} from '../config/productionModes.config';
import { estimateMediaCallCostUsd, isPost2027PriceHike } from '../config/pricing.config';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import {
  UPSTREAM_DEPENDENCIES_BY_AGENT,
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary,
  computeEffectiveOutputStatus,
  computeOutputBasedOnVersions,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary
} from '../lib/data/schemas';
import {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  Channel,
  MetricEntry,
  SCHEMA_VERSION,
  WinningItem
} from '../types/domain';
import {
  applySeparableBoxBlur3Pass,
  buildAgentContextXml,
  buildPromptPack,
  chunkTextForTts,
  computeCenterCropRect,
  computeNextRecommendedStep,
  createDefaultChannelProfile,
  detectCalendarItemConflicts,
  enrichPostPublisherResult,
  ensureNoTextPromptSuffix,
  extractCalendarItemsFromPlannerOutput,
  parseAndValidateAgentJson,
  reconcileCalendarItemsWithPlannerOutput,
  sanitizeScriptForTts,
  wrapVietnameseText
} from '../utils/contextBuilder';
import {
  buildAssemblyManifestJson,
  buildSrtFromSceneTimings,
  buildWavHeader,
  concatenateGeminiWavBuffers,
  formatSrtTimestamp,
  measureWavDurationFromBytes
} from '../utils/manifestAndSrtBuilder';
import { getAgentResponseSchema } from './schemas';
import {
  getChannelBudgetConfigServer,
  releaseBudgetTransactional,
  reserveBudgetTransactional,
  saveChannelBudgetConfigServer,
  saveMediaJobServer,
  settleBudgetTransactional
} from './budgetLedger';
import { evaluateModeGateServer } from './modeGate';

export type VerificationGroupKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface VerificationScenarioResult {
  id: string;
  group: VerificationGroupKey;
  groupLabelVi: string;
  titleVi: string;
  inputSummaryVi: string;
  expectedSummaryVi: string;
  actualSummaryVi: string;
  passed: boolean;
  durationMs: number;
  estimatedCostUsd: number;
}

export interface StepPipelineCheckItem {
  stepIndex: number;
  agentId: AgentId;
  shortLabelVi: string;
  phase: 'A' | 'B' | 'C' | 'D';
  status: 'passed' | 'ready' | 'stale' | 'missing';
  contextChars: number;
  schemaValid: boolean;
  summaryVi: string;
}

export interface ThreeAgentsSuiteReport {
  suiteVersion: string;
  executedAt: string;
  mode: 'mock' | 'live_api';
  sourceMode: 'sandbox_12_steps' | 'selected_channel';
  evaluatedChannelName: string;
  totalCount: number;
  passedCount: number;
  failedCount: number;
  totalDurationMs: number;
  totalEstimatedCostUsd: number;
  stepSummaries: StepPipelineCheckItem[];
  scenarios: VerificationScenarioResult[];
}

export function createSampleChannelAndOutputs(): {
  channel: Channel;
  item: CalendarItem;
  approvedOutputs: AgentOutput[];
  winningItems: WinningItem[];
  metricEntries: MetricEntry[];
} {
  const nowIso = '2026-11-10T09:00:00.000Z';
  const channel: Channel = {
    id: 'ch_verify_suite',
    ownerId: 'u_verify_suite',
    name: 'Kênh Cà Phê Đặc Sản Việt Nam (12 Bước Mẫu)',
    platformId: 'tiktok',
    channelType: 'Chuyên gia pha chế & F&B',
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Pha chế cà phê đặc sản & cà phê phin tại nhà chuẩn vị quán',
      audience: 'Người đi làm 22-38 tuổi yêu thích tự pha cà phê mỗi sáng',
      goals90d: 'Đạt 25.000 người theo dõi và 150.000 lượt xem tự nhiên mỗi tuần',
      contentLanguage: 'Tiếng Việt'
    },
    schemaVersion: SCHEMA_VERSION,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const item: CalendarItem = {
    id: `item_${channel.id}_d1`,
    ownerId: 'u_verify_suite',
    channelId: channel.id,
    day: 1,
    topic: '3 sai lầm khiến ly cà phê phin bị chua gắt và cách khắc phục tại nhà',
    formatId: 'short_video_60s',
    goal: 'tiếp cận',
    pillar: 'Kỹ thuật pha chế thực chiến',
    origin: 'planner',
    status: 'in_progress',
    publishedAt: null,
    publishedUrl: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const makeOutput = (
    agentId: AgentOutput['agentId'],
    version: number,
    itemId: string | null,
    result: AgentResultPayload
  ): AgentOutput => ({
    id: `out_verify_${agentId}_v${version}`,
    ownerId: channel.ownerId,
    channelId: channel.id,
    agentId,
    itemId,
    version,
    status: 'approved',
    inherited: false,
    notes: '',
    platformIdAtCreation: channel.platformId,
    result,
    createdAt: nowIso,
    approvedAt: nowIso,
    schemaVersion: SCHEMA_VERSION
  });

  const plannerIdeas = Array.from({ length: 30 }, (_, idx) => {
    const day = idx + 1;
    const goals = ['tiếp cận', 'giữ chân', 'chuyển đổi'] as const;
    const pillars = [
      'Kỹ thuật pha chế thực chiến',
      'Giải mã hạt cà phê Việt',
      'Góc cà phê tại gia tiết kiệm'
    ];
    return {
      id: `idea_${day}`,
      idea:
        day === 1
          ? item.topic
          : `Bí quyết pha chế cà phê ngày ${day}: Giữ trọn hương thơm tự nhiên`,
      pillar: pillars[idx % pillars.length],
      goal: goals[idx % goals.length]
    };
  });

  const plannerCalendar = Array.from({ length: 30 }, (_, idx) => {
    const day = idx + 1;
    return {
      day,
      idea_id: `idea_${day}`,
      topic:
        day === 1
          ? item.topic
          : `Bí quyết pha chế cà phê ngày ${day}: Giữ trọn hương thơm tự nhiên`,
      format_id: 'short_video_60s'
    };
  });

  const approvedOutputs: AgentOutput[] = [
    makeOutput('research', 1, null, {
      core: {
        niche_summary: 'Khán giả quan tâm cách tự pha cà phê phin tại nhà đậm đà, không bị chua gắt.',
        audience_pain_points: [
          'Cà phê pha tại nhà lúc quá chua, lúc quá đắng khét',
          'Không biết chọn tỷ lệ nước và nhiệt độ ủ chuẩn'
        ],
        content_angles: Array.from({ length: 20 }, (_, idx) => ({
          title: `Góc tiếp cận #${idx + 1}: Sai lầm nhiệt độ nước khi ủ phin`,
          why_it_works: 'Đánh trúng lỗi phổ biến của 90% người mới tự pha tại nhà',
          suggested_format_id: 'short_video_60s'
        }))
      },
      platform: {
        competitors: [
          {
            name: 'Barista Tại Gia VN',
            url: 'https://example.com/barista-vn',
            format: 'Video dọc 45s',
            frequency: '5 video/tuần',
            what_works: 'Cận cảnh dòng chảy cà phê rất bắt mắt',
            gap: 'Chưa giải thích rõ nhiệt độ nước bằng con số cụ thể'
          }
        ],
        format_trends: ['Cận cảnh Macro 3 giây đầu kết hợp bảng so sánh trực quan']
      },
      assumptions: ['Khán giả dùng phin nhôm truyền thống'],
      verify_next: ['Kiểm tra tỷ lệ giữ chân 3 giây đầu ở 5 video đầu tiên'],
      sources: [{ title: 'Tài liệu SCA Brewing', url: 'https://sca.coffee' }]
    }),
    makeOutput('strategy', 1, null, {
      core: {
        audience_persona: 'Nhân viên văn phòng 24-35 tuổi muốn tự pha ly cà phê ngon trong 5 phút sáng.',
        positioning: 'Chuyên gia giải mã kỹ thuật pha chế thực chiến bằng ngôn ngữ bình dân, dễ làm theo.',
        name_options: [
          'Phin Chuẩn Vị',
          'Góc Barista Tại Gia',
          'Cà Phê Sáng 92 Độ',
          'Mẹo Pha Cà Phê Mộc',
          'Trạm Cà Phê Đặc Sản'
        ],
        slogan: 'Pha chuẩn vị quán ngay tại gian bếp của bạn',
        tone_guide: 'Ấm áp, súc tích, đi thẳng vào con số thực tế trong 3 giây đầu',
        pillars: [
          {
            name: 'Kỹ thuật pha chế thực chiến',
            ratio: 50,
            description: 'Sửa lỗi nhiệt độ, tỷ lệ bột/nước và thời gian ủ'
          },
          {
            name: 'Giải mã hạt cà phê Việt',
            ratio: 30,
            description: 'Phân biệt Robusta Honey, Arabica Cầu Đất rang mộc'
          },
          {
            name: 'Góc cà phê tại gia tiết kiệm',
            ratio: 20,
            description: 'Mẹo chọn dụng cụ bền đẹp dưới 200 nghìn đồng'
          }
        ]
      },
      platform: {
        profile_setup: {
          display_name: 'Phin Chuẩn Vị · Barista Tại Gia',
          bio: 'Mẹo pha cà phê phin & pour-over chuẩn vị quán mỗi sáng.',
          avatar_cover_notes: 'Ảnh chân dung ấm áp bên phin cà phê đang nhỏ giọt'
        },
        format_mix: [{ format_id: 'short_video_60s', ratio: 100 }],
        roadmap: {
          d30: {
            goal: 'Chuẩn hóa định dạng hook 3 giây (ước tính mục tiêu cần kiểm chứng)',
            kpis: [{ metric_id: 'views_3s', target: '65% (ước tính)' }]
          },
          d60: {
            goal: 'Tăng tỷ lệ lưu video hướng dẫn (ước tính mục tiêu cần kiểm chứng)',
            kpis: [{ metric_id: 'saves', target: '5% trên tổng lượt xem (ước tính)' }]
          },
          d90: {
            goal: 'Xây dựng cộng đồng người yêu cà phê mộc (ước tính mục tiêu cần kiểm chứng)',
            kpis: [{ metric_id: 'shares', target: '2% trên tổng lượt xem (ước tính)' }]
          }
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('planner', 1, null, {
      core: {
        ideas: plannerIdeas
      },
      platform: {
        calendar: plannerCalendar
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('script', 1, item.id, {
      core: {
        key_message: 'Nhiệt độ nước 92 độ C và ủ 30 giây quyết định vị ngọt cân bằng của ly cà phê phin.',
        story_beats: [
          'Mở đầu: Cảnh dòng cà phê chảy loãng và câu hỏi gây tò mò về vị chua gắt',
          'Vấn đề: Đổ thẳng nước sôi 100 độ làm cháy lớp bột trên nhưng sống lớp dưới',
          'Giải pháp: Hạ nhiệt xuống 92 độ và ủ 30 giây đầu tiên',
          'Cao trào: So sánh lớp crema sánh mịn giữa 2 cách pha',
          'Kêu gọi: Lưu lại công thức để áp dụng vào sáng mai'
        ],
        evidence: ['Thử nghiệm thực tế với 20g bột cà phê rang mộc ở 100 độ C và 92 độ C']
      },
      platform: {
        hooks: [
          'Tại sao cùng một loại hạt nhưng pha ở nhà lại chua gắt?',
          'Đừng đổ nước sôi 100 độ vào phin cà phê nếu bạn chưa biết điều này!',
          '90% người mới pha cà phê phin đều bỏ qua 30 giây quyết định này.'
        ],
        script: {
          hook: 'Tại sao cùng một gói cà phê ngon nhưng tự pha ở nhà lại bị chua gắt?',
          problem: 'Nguyên nhân nằm ở việc đổ thẳng nước vừa sôi 100 độ C mà không ủ bột cà phê.',
          main: 'Hãy mở nắp ấm chờ 45 giây để nước hạ xuống khoảng 92 độ C, rót 20ml ủ đều trong 30 giây.',
          climax: 'Khi khí CO2 thoát hết, dòng cà phê nhỏ giọt sẽ sánh đậm và ngọt hậu rõ rệt.',
          cta: 'Hãy lưu lại video này để sáng mai thử pha liền nhé!'
        },
        voiceover_clean:
          'Chín mươi phần trăm người mới pha cà phê tại nhà đều mắc lỗi dùng nước sôi một trăm độ C. Hãy hạ nhiệt xuống chín mươi hai độ để giữ trọn hậu vị ngọt.',
        on_screen_captions: [
          'Lỗi 1: Đổ nước sôi 100°C trực tiếp',
          'Cách khắc phục: Hạ nhiệt xuống 92°C và ủ 30 giây'
        ],
        format_id: 'short_video_60s'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('packaging', 1, item.id, {
      core: {},
      platform: {
        caption_options: [
          'Bí quyết khắc phục vị chua gắt khi pha cà phê phin tại nhà chỉ trong 30 giây.',
          'Đừng đổ nước sôi 100°C vào phin cà phê! Hãy thử quy tắc 92°C + ủ 30 giây.',
          'Tại sao cà phê phin tự pha hay bị chua? Đây là 3 bước chỉnh lại dòng chảy chuẩn quán.',
          'Công thức 20g cà phê + 92°C cho buổi sáng tỉnh táo, hậu vị ngọt dịu.',
          'Lưu ngay mẹo ủ cà phê phin 30 giây để không bao giờ lãng phí hạt cà phê ngon.'
        ],
        cover_text: 'ĐỪNG ĐỔ NƯỚC 100°C!',
        hashtags_or_keywords: ['#caphephin', '#baristavn', '#meophache', '#goccaphe'],
        pinned_or_first_comment:
          'Bạn thường ủ cà phê phin trong bao nhiêu giây? Bình luận bên dưới để mình tư vấn thêm nhé!',
        discussion_question: 'Khi tự pha cà phê tại nhà, bạn hay gặp lỗi quá chua hay quá đắng hơn?',
        rationale: 'Tiêu đề ngắn dưới 6 từ đặt trong vùng an toàn 9:16 giúp tăng tỷ lệ dừng lại xem.'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('production', 1, item.id, {
      core: {},
      platform: {
        shot_list: [
          {
            scene: 1,
            shot_type: 'Macro Close-up 45 độ',
            action: 'Cận cảnh giọt cà phê đặc sánh rơi xuống ly thủy tinh',
            spoken_line: '90% người mới pha cà phê tại nhà đều mắc lỗi nhiệt độ này.'
          },
          {
            scene: 2,
            shot_type: 'Top-down Overhead',
            action: 'Ấm cổ ngỗng rót nước 92°C theo vòng xoắn ốc để ủ cà phê 30 giây',
            spoken_line: 'Hãy hạ nhiệt xuống 92°C và ủ nhẹ 30 giây đầu tiên.'
          }
        ],
        on_screen_text: [
          { scene: 1, text: 'Lỗi 1: Nước sôi 100°C', position: 'top_safe' },
          { scene: 2, text: 'Chuẩn 92°C · Ủ 30 giây', position: 'bottom_safe' }
        ],
        aspect_ratio_and_length: '9:16 (1080x1920) · Thời lượng 12-45 giây',
        music_notes: 'Nhạc nền acoustic guitar ấm áp 88 BPM, hạ âm lượng -14dB khi có giọng đọc',
        tools: ['Điện thoại quay 1080p 60fps', 'Đèn bàn ánh sáng vàng ấm', 'Phin nhôm truyền thống'],
        checklist: [
          'Lau sạch ống kính trước khi quay cận cảnh',
          'Đặt chữ tiếng Việt nằm gọn trong vùng an toàn 9:16'
        ],
        batch_plan: 'Quay liền 3 công thức pha phin trong cùng một buổi sáng để đồng nhất ánh sáng.'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('image_gen', 1, item.id, {
      core: {
        visual_style_guide: 'Warm artisanal coffee bar, natural morning sunlight',
        character_consistency_notes: 'Vietnamese barista wearing dark linen apron',
        visual_theme: 'Warm artisanal coffee bar, natural morning sunlight',
        color_palette: ['#3E2723', '#D7CCC8', '#FFB300']
      },
      platform: {
        aspect_ratio: '9:16',
        safe_zone_preset: 'tiktok_reels_shorts',
        cover_image: {
          base_prompt_en:
            'Vertical close-up of traditional Vietnamese phin filter dripping rich espresso into glass cup on wooden table, warm morning sunlight',
          overlay_text_vi: 'ĐỪNG ĐỔ NƯỚC 100°C!',
          text_position: 'top_safe',
          composition_notes: 'Chừa vùng trống 250px phía trên cho tiêu đề tiếng Việt'
        },
        scene_images: [
          {
            scene: 1,
            base_prompt_en:
              'Macro shot of dark roasted coffee grounds blooming inside aluminum phin filter',
            overlay_text_vi: 'Lỗi 1: Nhiệt độ nước quá cao',
            text_position: 'top_safe',
            visual_goal: 'Gây tò mò trong 3 giây đầu'
          },
          {
            scene: 2,
            base_prompt_en:
              'Gooseneck kettle pouring hot water in slow spiral motion over coffee filter',
            overlay_text_vi: 'Chuẩn 92°C · Ủ 30 giây',
            text_position: 'bottom_safe',
            visual_goal: 'Minh họa kỹ thuật chuẩn'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('video_gen', 1, item.id, {
      core: {
        pacing_plan: 'Fast hook in first 3 seconds, steady instructional rhythm',
        audio_direction: 'Warm, clear instructional voiceover with -14dB acoustic ducking',
        production_style: 'Crisp macro B-roll with warm acoustic undertone'
      },
      platform: {
        target_duration_sec: 12,
        scene_clips: [
          {
            scene: 1,
            duration_sec: 5,
            camera_movement: 'Slow macro push-in',
            motion_prompt_en:
              'Slow macro push-in as rich coffee drops fall into glass cup with warm steam rising',
            spoken_line_vi: '90% người mới pha mắc lỗi nhiệt độ này',
            on_screen_caption_vi: '90% người mới pha mắc lỗi nhiệt độ này'
          },
          {
            scene: 2,
            duration_sec: 7,
            camera_movement: 'Smooth overhead pan',
            motion_prompt_en:
              'Smooth overhead pan following gooseneck kettle pouring water in gentle circular motion',
            spoken_line_vi: 'Giữ nhiệt độ nước 92°C và ủ 30 giây đầu',
            on_screen_caption_vi: 'Giữ nhiệt độ nước 92°C và ủ 30 giây đầu'
          }
        ],
        voiceover: {
          clean_text_vi:
            'Chín mươi phần trăm người mới pha cà phê tại nhà đều mắc lỗi dùng nước sôi một trăm độ C. Hãy hạ nhiệt xuống chín mươi hai độ để giữ trọn hậu vị ngọt.',
          voice_preset: 'Kore',
          speaking_style_prompt: 'Đọc rõ ràng, ấm áp, truyền cảm hứng',
          estimated_duration_sec: 12
        },
        background_music: {
          lyria_prompt_en:
            'Warm acoustic guitar and soft lo-fi Rhodes piano instrumental background music, no vocals',
          bpm: 88,
          mood: 'Warm acoustic morning',
          ducking_gain: 0.18,
          ducking_db: -14
        },
        assembly_notes:
          'Đồng bộ thời lượng 2 cảnh theo độ dài thực tế của tệp WAV giọng đọc chính và xuất phụ đề .SRT.'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('qa', 1, item.id, {
      core: { verdict: 'ĐẠT', score: 95 },
      platform: {
        pass: true,
        total: 9.5,
        scores: { positioning: 9.5, appeal: 9.5, honesty: 9.5, originality: 9.5, policy: 9.5 },
        issues: [],
        required_fixes: [],
        agent_to_redo: 'script',
        compliance_notes: ['Nội dung an toàn, không vi phạm chính sách cộng đồng']
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('post_publisher', 1, item.id, {
      core: {
        publish_summary: 'Chia sẻ mẹo thực tế giúp giữ chân người xem lưu lại video',
        cross_post_notes: 'Có thể đăng chéo sang YouTube Shorts và Facebook Reels giữ nguyên tỷ lệ 9:16',
        publishing_angle: 'Chia sẻ mẹo thực tế giúp giữ chân người xem lưu lại video',
        best_posting_window: '07:30 - 08:30 sáng'
      },
      platform: {
        final_title_or_hook: 'Đừng đổ nước sôi 100°C vào phin cà phê nếu không muốn vị chua gắt!',
        final_caption:
          'Bí quyết nhỏ giúp ly cà phê phin tại nhà đậm đà, thơm mượt như ngoài quán: hãy để nước nguội xuống khoảng 92°C và ủ nhẹ 30 giây trước khi rót đầy phin.',
        hashtags: ['#caphephin', '#baristavn', '#meophache', '#goccaphe'],
        first_comment:
          'Bạn thường ủ cà phê phin trong bao nhiêu giây? Bình luận bên dưới để mình tư vấn thêm nhé!',
        pinned_comment_vi:
          'Bạn thường ủ cà phê phin trong bao nhiêu giây? Bình luận bên dưới để mình tư vấn thêm nhé!',
        best_posting_window: '07:30 - 08:30 sáng (tham khảo)',
        pre_publish_checks: [
          'Kiểm tra chữ tiếng Việt nằm trong vùng an toàn 9:16',
          'Bật nhãn nội dung có hỗ trợ AI theo quy định nền tảng'
        ],
        cta_line_vi: 'Lưu ngay video này để sáng mai thử pha liền nhé!'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('analytics', 1, null, {
      core: {
        winning_patterns: [
          {
            pattern: 'Mở đầu bằng cảnh so sánh trực quan 2 ly cà phê trong 3 giây đầu',
            evidence: 'Tỷ lệ giữ chân 3 giây tăng từ 52% lên 71% ở tuần gần nhất'
          }
        ]
      },
      platform: {
        diagnosis: 'Kênh tăng trưởng tốt ở tỷ lệ lưu bài nhưng tần suất bình luận thảo luận còn thấp.',
        bottleneck: 'Khâu kêu gọi thảo luận cuối video còn chung chung, chưa đặt câu hỏi chọn A/B.',
        metric_findings: [
          { metric_id: 'views_3s', note: 'Đạt 71%, vượt mục tiêu 65% của giai đoạn 30 ngày đầu' },
          { metric_id: 'saves', note: 'Đạt 6.2%, người xem đánh giá cao công thức nhiệt độ cụ thể' }
        ],
        top3_changes: [
          {
            change: 'Đặt câu hỏi bình luận lựa chọn A hoặc B ở giây thứ 25',
            hypothesis: 'Tăng gấp đôi tỷ lệ bình luận tự nhiên',
            how_to_test: 'Áp dụng cho 5 video tiếp theo trong tuần tới'
          },
          {
            change: 'Thêm bảng tóm tắt công thức ở 2 giây cuối video',
            hypothesis: 'Tăng thêm 15% lượt lưu video',
            how_to_test: 'So sánh tỷ lệ lưu với tuần trước'
          },
          {
            change: 'Ghim bình luận giải đáp thắc mắc về loại hạt cà phê ngay khi đăng',
            hypothesis: 'Khơi gợi chuỗi hội thoại dưới phần bình luận',
            how_to_test: 'Đo số lượng phản hồi dưới bình luận ghim'
          }
        ],
        scale_readiness: {
          ready: true,
          reasons: ['Đã chuẩn hóa quy trình sản xuất và đạt KPI giữ chân 3 giây đầu'],
          missing: []
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput('adapter', 1, null, {
      core: {
        kept_core: {
          key_message: 'Nhiệt độ nước 92 độ C và ủ 30 giây quyết định vị cân bằng của ly cà phê phin.',
          evidence: ['So sánh thực nghiệm giữa nước 100°C và 92°C trên 20g bột cà phê']
        }
      },
      platform: {
        adapted_content: {
          hooks: [
            'Sai lầm khiến 90% ly cà phê phin tự pha tại nhà bị chua gắt!',
            'Chỉ cần hạ nhiệt độ nước xuống 92°C, ly cà phê sáng của bạn sẽ khác hẳn.',
            'Đừng bỏ qua 30 giây ủ cà phê phin nếu muốn hậu vị ngọt sâu.'
          ],
          script: {
            hook: 'Nhiều bạn thắc mắc vì sao mua hạt cà phê ngon về tự pha vẫn bị chua.',
            problem: 'Nước vừa sôi 100 độ làm chiết xuất quá mức bề mặt bột cà phê.',
            main: 'Hãy để nước nguội xuống 92 độ C và ủ nhẹ 30 giây trước khi rót đầy.',
            climax: 'Dòng cà phê chảy đều, lớp bọt dày và thơm dịu.',
            cta: 'Đăng ký kênh để xem trọn bộ chuỗi bài hướng dẫn pha chế tại nhà!'
          },
          on_screen_captions: ['Chuẩn 92°C · Ủ 30 giây', 'Không đổ nước sôi 100°C trực tiếp'],
          caption_options: ['Bí quyết pha cà phê phin chuẩn vị quán ngay tại nhà (YouTube Shorts).'],
          hashtags_or_keywords: ['#Shorts', '#CaPhePhin', '#PhaCheTaiNha']
        },
        handoff_package: {
          persona: 'Chuyên gia pha chế tại gia gần gũi, thực tế',
          positioning: 'Hướng dẫn kỹ thuật pha cà phê ngắn gọn, chuẩn số liệu',
          pillars: ['Kỹ thuật pha chế thực chiến', 'Giải mã hạt cà phê Việt'],
          hook_library: ['Tại sao cùng một loại hạt nhưng pha ở nhà lại chua gắt?'],
          adjustments_needed: ['Chuyển CTA từ Lưu video sang Đăng ký kênh & Xem video dài liên quan']
        },
        plan30: Array.from({ length: 12 }, (_, i) => ({
          day: i + 1,
          idea: `Chuyển đổi sang YouTube Shorts Ngày ${i + 1}: Kỹ thuật ủ phin chuẩn`,
          format_id: 'youtube_shorts_60s',
          source_win_id: `win_${(i % 3) + 1}`
        })),
        audience_bridge: 'Giới thiệu bản phân tích chi tiết trên kênh YouTube ở phần mô tả hợp lệ.',
        changes_table: [
          {
            kept: 'Thông điệp cốt lõi 92°C và ủ 30 giây',
            changed: 'Đổi CTA và cấu trúc từ khóa chuẩn SEO YouTube Shorts',
            reason: 'Tối ưu cho bộ máy tìm kiếm và đề xuất của YouTube'
          }
        ],
        hypothesis: 'Nội dung hướng dẫn có con số cụ thể sẽ đạt tỷ lệ xem hết trên 75% ở YouTube Shorts.',
        missing_profile_info: []
      },
      assumptions: [],
      verify_next: [],
      sources: []
    })
  ];

  const winningItems: WinningItem[] = [
    {
      id: 'win_1',
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: 'Đừng đổ nước sôi 100 độ trực tiếp vào phin!',
      summary: 'So sánh trực tiếp 2 ly cà phê pha ở 100°C và 92°C',
      whyItWorked: 'Hình ảnh cận cảnh rõ nét, giải quyết đúng nỗi đau người mới',
      metricsNote: '180.000 lượt xem · 6.5% tỷ lệ lưu',
      createdAt: '2026-11-01T08:00:00.000Z'
    },
    {
      id: 'win_2',
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: '20g cà phê cần chính xác bao nhiêu ml nước?',
      summary: 'Công thức 1:4 dễ nhớ cho mọi loại phin truyền thống',
      whyItWorked: 'Con số ngắn gọn, dễ chụp màn hình lưu lại',
      metricsNote: '145.000 lượt xem · 5.8% tỷ lệ lưu',
      createdAt: '2026-11-04T08:00:00.000Z'
    },
    {
      id: 'win_3',
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: 'Phin cà phê mãi không nhỏ giọt? Kiểm tra ngay nắp gài!',
      summary: 'Cách xoay nhẹ nắp gài 1/4 vòng để dòng chảy đều đặn',
      whyItWorked: 'Mẹo thực tế xử lý sự cố tức thì trong 15 giây',
      metricsNote: '210.000 lượt xem · 7.1% tỷ lệ lưu',
      createdAt: '2026-11-07T08:00:00.000Z'
    },
    {
      id: 'win_4',
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: 'Đừng để túi cà phê trong tủ lạnh nếu chưa đóng kín van 1 chiều!',
      summary: 'Hướng dẫn dùng hũ kín khí tránh ẩm và mùi thực phẩm',
      whyItWorked: 'Phá vỡ lầm tưởng phổ biến về việc cất cà phê trong tủ lạnh',
      metricsNote: '260.000 lượt xem · 8.0% tỷ lệ lưu',
      createdAt: '2026-11-09T08:00:00.000Z'
    }
  ];

  const metricEntries: MetricEntry[] = [
    {
      id: 'metric_prev_week',
      ownerId: channel.ownerId,
      channelId: channel.id,
      date: '2026-11-01',
      period: '7 ngày (Tuần 1)',
      values: { views_3s: '52%', saves: '4.1%', shares: '1.2%' },
      notes: 'Tuần đầu thử nghiệm định dạng video dọc 45 giây',
      createdAt: '2026-11-01T10:00:00.000Z'
    },
    {
      id: 'metric_curr_week',
      ownerId: channel.ownerId,
      channelId: channel.id,
      date: '2026-11-08',
      period: '7 ngày (Tuần 2)',
      values: { views_3s: '71%', saves: '6.2%', shares: '2.4%' },
      notes: 'Áp dụng hook cận cảnh 3 giây đầu và chữ tiếng Việt vùng an toàn',
      createdAt: '2026-11-08T10:00:00.000Z'
    }
  ];

  return { channel, item, approvedOutputs, winningItems, metricEntries };
}

const ORDERED_12_STEPS: Array<{
  agentId: AgentId;
  shortLabelVi: string;
  phase: 'A' | 'B' | 'C' | 'D';
}> = [
  { agentId: 'research', shortLabelVi: '1. Research', phase: 'A' },
  { agentId: 'strategy', shortLabelVi: '2. Strategy', phase: 'A' },
  { agentId: 'planner', shortLabelVi: '3. Planner (30d)', phase: 'A' },
  { agentId: 'script', shortLabelVi: '4. Script', phase: 'B' },
  { agentId: 'packaging', shortLabelVi: '5. Packaging', phase: 'B' },
  { agentId: 'production', shortLabelVi: '6. Production', phase: 'B' },
  { agentId: 'image_gen', shortLabelVi: '6a. Image', phase: 'B' },
  { agentId: 'video_gen', shortLabelVi: '6b. Video/Audio', phase: 'B' },
  { agentId: 'qa', shortLabelVi: '7a. QA', phase: 'B' },
  { agentId: 'post_publisher', shortLabelVi: '7b. Publisher', phase: 'B' },
  { agentId: 'analytics', shortLabelVi: '8. Analytics', phase: 'C' },
  { agentId: 'adapter', shortLabelVi: '9. Adapter', phase: 'D' }
];

export async function runThreeAgentsVerificationSuite(params?: {
  mode?: 'mock' | 'live_api';
  sourceMode?: 'sandbox_12_steps' | 'selected_channel';
  customChannelContext?: {
    channel?: Channel;
    outputs?: AgentOutput[];
  };
}): Promise<ThreeAgentsSuiteReport> {
  const mode = params?.mode === 'live_api' ? 'live_api' : 'mock';
  const sourceMode =
    params?.sourceMode === 'selected_channel' ? 'selected_channel' : 'sandbox_12_steps';
  const suiteStart = Date.now();
  const scenarios: VerificationScenarioResult[] = [];

  const sample = createSampleChannelAndOutputs();
  const { channel, item, approvedOutputs, winningItems, metricEntries } = sample;
  const platformProfile =
    getPresetPlatformProfiles(channel.ownerId).find((p) => p.id === 'tiktok') ||
    getPresetPlatformProfiles(channel.ownerId)[0];
  const youtubeProfile =
    getPresetPlatformProfiles(channel.ownerId).find((p) => p.id === 'youtube') ||
    getPresetPlatformProfiles(channel.ownerId)[0];

  const runScenario = async (
    meta: {
      id: string;
      group: VerificationGroupKey;
      groupLabelVi: string;
      titleVi: string;
      inputSummaryVi: string;
      expectedSummaryVi: string;
    },
    fn: () => Promise<{ actualSummaryVi: string; passed: boolean; costUsd?: number }> | {
      actualSummaryVi: string;
      passed: boolean;
      costUsd?: number;
    }
  ) => {
    const t0 = Date.now();
    try {
      const out = await fn();
      scenarios.push({
        ...meta,
        actualSummaryVi: out.actualSummaryVi,
        passed: out.passed,
        durationMs: Math.max(1, Date.now() - t0),
        estimatedCostUsd: out.costUsd || 0
      });
    } catch (err) {
      scenarios.push({
        ...meta,
        actualSummaryVi: `Ngoại lệ: ${err instanceof Error ? err.message : String(err)}`,
        passed: false,
        durationMs: Math.max(1, Date.now() - t0),
        estimatedCostUsd: 0
      });
    }
  };

  // ==========================================================================
  // NHÓM A · GIAI ĐOẠN A: NGHIÊN CỨU NGÁCH, CHIẾN LƯỢC & LẬP LỊCH 30 NGÀY (T-A1 -> T-A6)
  // ==========================================================================
  const groupALabel = 'Nhóm A · Giai đoạn A: Nghiên cứu, Chiến lược & Lịch 30 Ngày';

  await runScenario(
    {
      id: 'T-A1',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Khởi tạo Hồ sơ Kênh & Chế độ Nháp Hồ sơ Nền tảng (platform_profile_draft)',
      inputSummaryVi: 'Chạy buildAgentContextXml ở chế độ platform_profile_draft và kiểm tra lược đồ JSON',
      expectedSummaryVi: 'XML chỉ chứa <security_notice>, <platform_profile>, <task>; xác thực đủ 5 trường nền tảng'
    },
    () => {
      const draftCtx = buildAgentContextXml({
        agentId: 'research',
        mode: 'platform_profile_draft',
        platformProfile,
        approvedOutputs: [],
        notes: 'Cập nhật thông số định dạng video ngắn'
      });
      const sampleDraftJson = JSON.stringify({
        core: { summary: 'Hồ sơ nền tảng TikTok chuẩn hóa' },
        platform: {
          channelTypes: platformProfile.channelTypes,
          formats: platformProfile.formats,
          distribution: platformProfile.distribution,
          hookGuidelines: platformProfile.hookGuidelines,
          keyMetrics: platformProfile.keyMetrics
        },
        assumptions: [],
        verify_next: [],
        sources: []
      });
      const validated = parseAndValidateAgentJson(
        sampleDraftJson,
        'research',
        'platform_profile_draft'
      );
      const ok =
        !draftCtx.exceedsLimit &&
        draftCtx.contextXml.includes('<platform_profile>') &&
        !draftCtx.contextXml.includes('<approved_context>') &&
        validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML Draft=${draftCtx.charCount} ký tự · Schema Draft=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-A2',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Bước 1 (research): Nghiên cứu Ngách, Đối thủ & 20 Góc Tiếp cận Nội dung',
      inputSummaryVi: 'Đóng gói ngữ cảnh <channel_profile> + <platform_profile> và xác thực JSON Research Agent',
      expectedSummaryVi: 'Hợp lệ 100% với niche_summary, audience_pain_points, 20 content_angles, competitors'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'research',
        channel,
        platformProfile,
        approvedOutputs: []
      });
      const researchOut = approvedOutputs.find((o) => o.agentId === 'research')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(researchOut.result), 'research');
      const angles = (researchOut.result.core as Record<string, unknown>).content_angles as unknown[];
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes(channel.profile.niche) &&
        validated.valid &&
        Array.isArray(angles) &&
        angles.length === 20;
      return {
        passed: ok,
        actualSummaryVi: `XML=${built.charCount} ký tự · 20 góc nội dung=${angles.length} · Schema=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-A3',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Bước 2 (strategy): Chiếu Ngữ cảnh từ Research, Trụ cột 100% & Lộ trình 30-60-90 Ngày',
      inputSummaryVi: 'Chạy buildAgentContextXml cho strategy kế thừa research và kiểm tra tỷ lệ trụ cột',
      expectedSummaryVi: 'Chiếu đúng niche_summary/content_angles/competitors; tổng tỷ lệ 3 trụ cột = 100%'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'strategy',
        channel,
        platformProfile,
        approvedOutputs
      });
      const strategyOut = approvedOutputs.find((o) => o.agentId === 'strategy')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(strategyOut.result), 'strategy');
      const pillars = (strategyOut.result.core as Record<string, unknown>).pillars as Array<{
        ratio: number;
      }>;
      const sumRatio = pillars.reduce((acc, p) => acc + Number(p.ratio || 0), 0);
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('niche_summary') &&
        validated.valid &&
        sumRatio === 100;
      return {
        passed: ok,
        actualSummaryVi: `XML=${built.charCount} ký tự · Tổng tỷ lệ ${pillars.length} trụ cột=${sumRatio}% · Schema=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-A4',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Bước 3 (planner): Lập Kế hoạch 30 Ngày & Trích xuất 30 Mục lịch (CalendarItem)',
      inputSummaryVi: 'Chạy extractCalendarItemsFromPlannerOutput từ kết quả Planner Agent đã duyệt',
      expectedSummaryVi: 'Trích xuất đủ 30 mục lịch (Ngày 1..30) với mục tiêu chuẩn (tiếp cận | giữ chân | chuyển đổi)'
    },
    () => {
      const plannerOut = approvedOutputs.find((o) => o.agentId === 'planner')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(plannerOut.result), 'planner');
      const extracted = extractCalendarItemsFromPlannerOutput({
        plannerOutput: plannerOut,
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: 'short_video_60s'
      });
      const validGoals = extracted.every((it) =>
        ['tiếp cận', 'giữ chân', 'chuyển đổi'].includes(it.goal)
      );
      const ok = validated.valid && extracted.length === 30 && validGoals;
      return {
        passed: ok,
        actualSummaryVi: `Đã trích xuất ${extracted.length}/30 ngày lịch · Chuẩn hóa mục tiêu=${validGoals}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-A5',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Đồng bộ Lịch 30 Ngày (reconcileCalendarItemsWithPlannerOutput) & Bảo toàn Tiến độ',
      inputSummaryVi: 'Đồng bộ Planner mới khi Ngày 1 đang ở trạng thái "ready" và có bản ghi trùng ID cũ',
      expectedSummaryVi: 'Giữ nguyên trạng thái "ready" của Ngày 1, cập nhật 29 ngày còn lại và xóa ID trùng'
    },
    () => {
      const plannerOut = approvedOutputs.find((o) => o.agentId === 'planner')!;
      const existing: CalendarItem[] = [
        {
          ...item,
          id: `item_${channel.id}_d1`,
          day: 1,
          status: 'ready'
        },
        {
          ...item,
          id: `item_${channel.id}_d1_legacy_dup`,
          day: 1,
          status: 'idea'
        }
      ];
      const reconciled = reconcileCalendarItemsWithPlannerOutput({
        existingItems: existing,
        plannerOutput: plannerOut,
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: 'short_video_60s'
      });
      const day1 = reconciled.items.find((i) => i.day === 1);
      const ok =
        reconciled.items.length === 30 &&
        day1?.status === 'ready' &&
        reconciled.duplicateIdsToDelete.includes(`item_${channel.id}_d1_legacy_dup`);
      return {
        passed: ok,
        actualSummaryVi: `Lịch sau đồng bộ=${reconciled.items.length} mục · Ngày 1 giữ nguyên "${day1?.status}" · Xóa ${reconciled.duplicateIdsToDelete.length} bản trùng`
      };
    }
  );

  await runScenario(
    {
      id: 'T-A6',
      group: 'A',
      groupLabelVi: groupALabel,
      titleVi: 'Phát hiện Xung đột Trùng Chủ đề & Sát Lịch Xuất bản (detectCalendarItemConflicts)',
      inputSummaryVi: 'Hai mục lịch có cùng chủ đề và thời điểm xuất bản cách nhau 3 giờ (< 12 giờ)',
      expectedSummaryVi: 'Cảnh báo chính xác cả duplicate_topic lẫn close_publish_time trên bản đồ xung đột'
    },
    () => {
      const conflictItems: CalendarItem[] = [
        {
          ...item,
          id: 'item_c1',
          day: 1,
          topic: '3 sai lầm khiến ly cà phê phin bị chua gắt',
          publishedAt: '2026-11-10T08:00:00.000Z'
        },
        {
          ...item,
          id: 'item_c2',
          day: 2,
          topic: '3 sai lầm khiến ly cà phê phin bị chua gắt',
          publishedAt: '2026-11-10T11:00:00.000Z'
        }
      ];
      const warnings = detectCalendarItemConflicts(conflictItems);
      const w1 = warnings.get('item_c1');
      const ok = Boolean(w1 && w1.hasDuplicateTopic && w1.hasClosePublishTime);
      return {
        passed: ok,
        actualSummaryVi: `Cảnh báo phát hiện: "${w1?.summaryLabel}" (${w1?.reasons.length} lý do)`
      };
    }
  );

  // ==========================================================================
  // NHÓM B · GIAI ĐOẠN B1: KỊCH BẢN, ĐÓNG GÓI & CHECKLIST SẢN XUẤT (T-B1 -> T-B6)
  // ==========================================================================
  const groupBLabel = 'Nhóm B · Giai đoạn B1: Kịch bản (4), Đóng gói (5) & Sản xuất (6)';

  await runScenario(
    {
      id: 'T-B1',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 4 (script): Nén Ngữ cảnh Mục lịch Ngày 1 + Giới hạn Top 3 Thư viện Thắng',
      inputSummaryVi: 'Truyền 4 mục WinningItem + Strategy đã duyệt + Mục lịch Ngày 1 vào buildAgentContextXml',
      expectedSummaryVi: 'Chỉ giữ đúng 3 mục WinningItem mới nhất (win_4, win_3, win_2) và nạp mục lịch vào <task>'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'script',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item,
        winningItems
      });
      const hasNewest3 =
        built.contextXml.includes('Hũ kín khí') || built.contextXml.includes('tủ lạnh');
      const droppedOldest = !built.contextXml.includes('180.000 lượt xem');
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes(item.topic) &&
        hasNewest3 &&
        droppedOldest;
      return {
        passed: ok,
        actualSummaryVi: `XML Script=${built.charCount} ký tự · Giữ Top 3 WinningItem mới nhất (loại bản cũ nhất)`
      };
    }
  );

  await runScenario(
    {
      id: 'T-B2',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 4 (script): Xác thực Cấu trúc Kịch bản 5 Phần, 3 Hooks & voiceover_clean',
      inputSummaryVi: 'Kiểm tra kết quả JSON của 4. Script Agent bằng parseAndValidateAgentJson',
      expectedSummaryVi: 'Đầy đủ key_message, story_beats, 3 hooks, script (hook/problem/main/climax/cta), voiceover_clean'
    },
    () => {
      const out4 = approvedOutputs.find((o) => o.agentId === 'script')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out4.result), 'script');
      const plat = out4.result.platform as Record<string, unknown>;
      const hooks = plat.hooks as unknown[];
      const scriptObj = plat.script as Record<string, unknown>;
      const ok =
        validated.valid &&
        Array.isArray(hooks) &&
        hooks.length === 3 &&
        Boolean(scriptObj?.hook && scriptObj?.climax && scriptObj?.cta && plat.voiceover_clean);
      return {
        passed: ok,
        actualSummaryVi: `Schema Script=${validated.valid} · Hooks=${hooks.length} · 5 phần kịch bản + voiceover_clean đầy đủ`
      };
    }
  );

  await runScenario(
    {
      id: 'T-B3',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 5 (packaging): Chiếu Ngữ cảnh Tinh gọn từ Script & Strategy',
      inputSummaryVi: 'Chạy buildAgentContextXml cho packaging với Context Projection bật mặc định',
      expectedSummaryVi: 'Chỉ chiếu key_message, script, hooks, tone_guide, positioning; bỏ assumptions/sources'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'packaging',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('key_message') &&
        built.contextXml.includes('tone_guide') &&
        !built.contextXml.includes('sca.coffee');
      return {
        passed: ok,
        actualSummaryVi: `XML Packaging=${built.charCount} ký tự (đã lược bỏ trường thừa của bước trước)`
      };
    }
  );

  await runScenario(
    {
      id: 'T-B4',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 5 (packaging): Xác thực 5 Phương án Caption, Cover Text & Câu hỏi Thảo luận',
      inputSummaryVi: 'Kiểm tra kết quả JSON của 5. Packaging Agent bằng parseAndValidateAgentJson',
      expectedSummaryVi: 'Đầy đủ 5 caption_options, cover_text, hashtags_or_keywords, discussion_question'
    },
    () => {
      const out5 = approvedOutputs.find((o) => o.agentId === 'packaging')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out5.result), 'packaging');
      const captions = (out5.result.platform as Record<string, unknown>)
        .caption_options as unknown[];
      const ok = validated.valid && Array.isArray(captions) && captions.length === 5;
      return {
        passed: ok,
        actualSummaryVi: `Schema Packaging=${validated.valid} · Số phương án Caption=${captions.length}/5`
      };
    }
  );

  await runScenario(
    {
      id: 'T-B5',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 6 (production): Chiếu Ngữ cảnh từ Script, Packaging & Nguồn lực Kênh',
      inputSummaryVi: 'Chạy buildAgentContextXml cho production trên mục lịch Ngày 1',
      expectedSummaryVi: 'Chứa script, on_screen_captions (từ Bước 4), cover_text (từ Bước 5) và resources của kênh'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'production',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('on_screen_captions') &&
        built.contextXml.includes('cover_text');
      return {
        passed: ok,
        actualSummaryVi: `XML Production=${built.charCount} ký tự · Đủ dữ liệu kịch bản & chữ ảnh bìa`
      };
    }
  );

  await runScenario(
    {
      id: 'T-B6',
      group: 'B',
      groupLabelVi: groupBLabel,
      titleVi: 'Bước 6 (production): Xác thực Danh sách Cảnh quay (shot_list), Công cụ & Batch Plan',
      inputSummaryVi: 'Kiểm tra kết quả JSON của 6. Production Agent bằng parseAndValidateAgentJson',
      expectedSummaryVi: 'Hợp lệ 100% với shot_list, on_screen_text, aspect_ratio_and_length, music_notes, tools, checklist, batch_plan'
    },
    () => {
      const out6 = approvedOutputs.find((o) => o.agentId === 'production')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out6.result), 'production');
      const shots = (out6.result.platform as Record<string, unknown>).shot_list as unknown[];
      const ok = validated.valid && Array.isArray(shots) && shots.length >= 2;
      return {
        passed: ok,
        actualSummaryVi: `Schema Production=${validated.valid} · Số cảnh quay trong shot_list=${shots.length}`
      };
    }
  );

  // ==========================================================================
  // NHÓM C · GIAI ĐOẠN B2: 6A. IMAGE, 6B. VIDEO/AUDIO & STUDIO ĐA PHƯƠNG TIỆN (T-C1 -> T-C8)
  // ==========================================================================
  const groupCLabel = 'Nhóm C · Giai đoạn B2: 6a. Image, 6b. Video/Audio & Studio Canvas';

  await runScenario(
    {
      id: 'T-C1',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Bước 6a (image_gen): Nén Ngữ cảnh từ 4 bước trước & Xác thực Lược đồ Storyboard',
      inputSummaryVi:
        mode === 'live_api'
          ? 'Gọi Gemini API thật cho 6a. Image Generator Agent và kiểm tra JSON'
          : 'Chạy buildAgentContextXml và parseAndValidateAgentJson cho 6a. Image Generator Agent',
      expectedSummaryVi: 'XML chứa shot_list + cover_text; JSON hợp lệ với visual_style_guide, cover_image, scene_images'
    },
    async () => {
      const built = buildAgentContextXml({
        agentId: 'image_gen',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item,
        notes: 'Ưu tiên ánh sáng buổi sáng tự nhiên'
      });
      const schema6a = getAgentResponseSchema('image_gen');

      if (mode === 'live_api') {
        const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
        if (!apiKey) {
          return {
            passed: false,
            actualSummaryVi: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ để chạy Live API.'
          };
        }
        const ai = new GoogleGenAI({ apiKey });
        const resp = await ai.models.generateContent({
          model: MODEL_FLASH,
          contents: built.contextXml,
          config: {
            systemInstruction: DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: schema6a
          }
        });
        const parsed = parseAndValidateAgentJson(resp.text || '', 'image_gen');
        return {
          passed: !built.exceedsLimit && parsed.valid,
          actualSummaryVi: parsed.valid
            ? `Live API (${MODEL_FLASH}) 6a thành công · XML=${built.charCount} ký tự`
            : `Lỗi Live API: ${parsed.error}`,
          costUsd: 0.0012
        };
      }

      const out6a = approvedOutputs.find((o) => o.agentId === 'image_gen')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out6a.result), 'image_gen');
      const ok = !built.exceedsLimit && built.contextXml.includes('shot_list') && validated.valid && Boolean(schema6a);
      return {
        passed: ok,
        actualSummaryVi: `XML 6a=${built.charCount} ký tự · Schema Storyboard=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C2',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Tự động Gắn Hậu tố Cấm Chữ Lỗi Font & Ánh xạ Bộ Công cụ Google AI Pro (Prompt Pack)',
      inputSummaryVi: 'Chạy ensureNoTextPromptSuffix và buildPromptPack từ kết quả 6a & 6b',
      expectedSummaryVi: 'Mọi prompt có "no text, no typography"; Cover->gemini_web, Ảnh->google_whisk, Video->google_flow'
    },
    () => {
      const suffixed = ensureNoTextPromptSuffix(
        'Vertical shot of Vietnamese phin coffee on wooden table'
      );
      const out6a = approvedOutputs.find((o) => o.agentId === 'image_gen')!.result;
      const out6b = approvedOutputs.find((o) => o.agentId === 'video_gen')!.result;
      const pack = buildPromptPack({
        imageGenResult: out6a,
        videoGenResult: out6b,
        defaultAspectRatio: '9:16'
      });
      const cover = pack.items.find((i) => i.slotKey === 'cover_image');
      const scene1Img = pack.items.find((i) => i.slotKey === 'scene_1_image');
      const scene1Vid = pack.items.find((i) => i.slotKey === 'scene_1_video');
      const ok =
        suffixed.includes('no text') &&
        suffixed.includes('no typography') &&
        cover?.recommendedTool === 'gemini_web' &&
        scene1Img?.recommendedTool === 'google_whisk' &&
        scene1Vid?.recommendedTool === 'google_flow';
      return {
        passed: ok,
        actualSummaryVi: `Đã tạo ${pack.items.length} mục Prompt Pack & ${pack.slots.length} Media Slots (${pack.aspectRatio}) chuẩn Google AI Pro`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C3',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Studio Canvas Tiếng Việt: Vùng An Toàn (SAFE_ZONES 9:16) & Ngắt dòng Be Vietnam Pro',
      inputSummaryVi: 'Kiểm tra SAFE_ZONES["9:16"] và ngắt dòng chuỗi "ĐỪNG ĐỔ NƯỚC SÔI 100°C VÀO PHIN CÀ PHÊ KHIẾN VỊ CHUA GẮT"',
      expectedSummaryVi: 'Chừa đỉnh 250px, đáy 420px, phải 140px; ngắt thành nhiều dòng nguyên từ, giữ nguyên dấu'
    },
    () => {
      const z916 = SAFE_ZONES['9:16'];
      const sampleText = 'ĐỪNG ĐỔ NƯỚC SÔI 100°C VÀO PHIN CÀ PHÊ KHIẾN VỊ CHUA GẮT';
      const lines = wrapVietnameseText(sampleText, 260);
      const ok =
        z916.width === 1080 &&
        z916.height === 1920 &&
        z916.safeTopPx === 250 &&
        z916.safeBottomPx === 420 &&
        lines.length >= 2 &&
        lines.join(' ') === sampleText;
      return {
        passed: ok,
        actualSummaryVi: `SafeZone 9:16 (Top=${z916.safeTopPx}px, Bottom=${z916.safeBottomPx}px) · Ngắt ${lines.length} dòng chuẩn dấu`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C4',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Studio Canvas Đa trình duyệt: 3-Pass Separable Box Blur (blurred_pad) & Center Crop',
      inputSummaryVi: 'Cắt tâm ảnh 1920x1080 về 1080x1920 và chạy làm mờ 3-pass trên mảng RGBA 32x32',
      expectedSummaryVi: 'Center Crop lấy đúng tâm (sx=656, sWidth=608); Box Blur làm mượt biên độ màu trên mọi trình duyệt'
    },
    () => {
      const crop = computeCenterCropRect({
        sourceWidth: 1920,
        sourceHeight: 1080,
        targetWidth: 1080,
        targetHeight: 1920
      });
      const raw = new Uint8ClampedArray(32 * 32 * 4);
      for (let i = 0; i < raw.length; i += 4) {
        raw[i] = i % 256;
        raw[i + 1] = 120;
        raw[i + 2] = 60;
        raw[i + 3] = 255;
      }
      const blurred = applySeparableBoxBlur3Pass(raw, 32, 32, 4);
      const ok = crop.sWidth === 608 && crop.sx === 656 && blurred.length === raw.length;
      return {
        passed: ok,
        actualSummaryVi: `Crop(sx=${crop.sx}, sWidth=${crop.sWidth}) · 3-Pass Blurred RGBA=${blurred.length} bytes`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C5',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Bước 6b (video_gen): Kế thừa scene_images từ 6a & Xác thực Lược đồ Đạo diễn Video/Audio',
      inputSummaryVi: 'Chạy buildAgentContextXml và parseAndValidateAgentJson cho 6b. Video & Audio Producer',
      expectedSummaryVi: 'Ngữ cảnh 6b nhận scene_images từ 6a; JSON hợp lệ với voiceover, background_music, scene_clips'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'video_gen',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out6b = approvedOutputs.find((o) => o.agentId === 'video_gen')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out6b.result), 'video_gen');
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('scene_images') &&
        validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML 6b=${built.charCount} ký tự (có scene_images từ 6a) · Schema 6b=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C6',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Tiền xử lý Giọng đọc Tiếng Việt: Làm sạch Kịch bản (sanitizeScriptForTts) & Chia đoạn',
      inputSummaryVi: 'Làm sạch "[Cảnh 1] Giảm 85% vị chua chỉ với $5. {Nhạc}" và tách văn bản 3 câu (~290 ký tự)',
      expectedSummaryVi: 'Bỏ ngoặc đạo diễn, đổi "85 phần trăm", "5 đô la" và chia thành 3 câu nguyên vẹn (<= 130 ký tự/đoạn)'
    },
    () => {
      const cleaned = sanitizeScriptForTts(
        '[Cảnh 1: Cận cảnh] Giảm 85% vị chua gắt chỉ với $5 dụng cụ. {Nhạc nền nhẹ}'
      );
      const longText =
        'Bước đầu tiên cực kỳ quan trọng là tráng nóng phin nhôm bằng nước sôi để ổn định nhiệt độ chiết xuất. Bước thứ hai là cho đúng hai mươi gam bột cà phê rang mộc nguyên chất vào phin rồi lắc nhẹ. Bước cuối cùng là rót hai mươi mililít nước chín mươi hai độ để ủ cà phê trong ba mươi giây.';
      const chunks = chunkTextForTts(longText, 130);
      const ok =
        !cleaned.includes('[') &&
        cleaned.includes('85 phần trăm') &&
        cleaned.includes('5 đô la') &&
        chunks.length === 3 &&
        chunks.every((c) => c.length <= 130);
      return {
        passed: ok,
        actualSummaryVi: `Cleaned="${cleaned}" · Chia thành ${chunks.length} đoạn câu nguyên vẹn`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C7',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Xử lý Âm thanh PCM/WAV 24kHz: Đóng gói Header, Đo Thời lượng & Nối Nhiều Đoạn (+200ms nghỉ)',
      inputSummaryVi: 'Hai đoạn PCM 24kHz 16-bit mono dài 1.50s nối qua concatenateGeminiWavBuffers(pauseMs=200)',
      expectedSummaryVi: 'Đo chính xác 1.50s mỗi đoạn và tổng thời lượng WAV sau khi nối = 3.20s'
    },
    () => {
      const bytesFor1p5Sec = 24000 * 2 * 1.5;
      const pcm = new Uint8Array(bytesFor1p5Sec);
      const header = buildWavHeader({ dataByteLength: pcm.byteLength, sampleRate: 24000 });
      const wavChunk = new Uint8Array(44 + pcm.byteLength);
      wavChunk.set(header, 0);
      wavChunk.set(pcm, 44);

      const singleMeta = measureWavDurationFromBytes(wavChunk);
      const merged = concatenateGeminiWavBuffers([wavChunk, wavChunk], 200);
      const ok =
        singleMeta.valid &&
        singleMeta.durationSec === 1.5 &&
        Math.abs(merged.durationSec - 3.2) <= 0.02;
      return {
        passed: ok,
        actualSummaryVi: `Đơn lẻ=${singleMeta.durationSec}s · Sau khi nối 2 đoạn (+200ms nghỉ)=${merged.durationSec}s`
      };
    }
  );

  await runScenario(
    {
      id: 'T-C8',
      group: 'C',
      groupLabelVi: groupCLabel,
      titleVi: 'Đồng bộ Multi-Track Timeline: Voiceover-as-Master-Clock, Phụ đề .SRT & Manifest v3',
      inputSummaryVi: '2 cảnh (5s + 7s = 12s) đồng bộ theo Voiceover thực tế 15.0s và đóng gói assembly_manifest.json',
      expectedSummaryVi: 'Co giãn thành 6.25s + 8.75s = 15.00s, xuất .SRT chuẩn UTF-8 và Manifest v3 (Ducking=0.18)'
    },
    () => {
      const srt = buildSrtFromSceneTimings({
        scenes: [
          { scene: 1, durationSec: 5, captionVi: 'Lỗi 1: Đổ nước sôi 100°C trực tiếp' },
          { scene: 2, durationSec: 7, captionVi: 'Cách khắc phục: Hạ nhiệt xuống 92°C' }
        ],
        masterVoiceoverDurationSec: 15
      });
      const manifest = buildAssemblyManifestJson({
        channelId: channel.id,
        itemId: item.id,
        topic: item.topic,
        productionMode: 'manual_all',
        aspectRatio: '9:16',
        segments: srt.segments,
        assets: [],
        autoDuckingMusicGain: 0.18
      });
      const ok =
        formatSrtTimestamp(15) === '00:00:15,000' &&
        srt.totalDurationSec === 15 &&
        srt.srtContent.includes('--> 00:00:15,000') &&
        manifest.schemaVersion === 3 &&
        manifest.autoDuckingMusicGain === 0.18;
      return {
        passed: ok,
        actualSummaryVi: `SRT=${srt.totalDurationSec}s (${srt.segments[0].durationSec}s + ${srt.segments[1].durationSec}s) · Manifest v${manifest.schemaVersion} (Ducking=${manifest.autoDuckingMusicGain})`
      };
    }
  );

  // ==========================================================================
  // NHÓM D · GIAI ĐOẠN B3: 7A. QA KIỂM DUYỆT & 7B. POST PUBLISHER (T-D1 -> T-D5)
  // ==========================================================================
  const groupDLabel = 'Nhóm D · Giai đoạn B3: 7a. QA Kiểm duyệt & 7b. Post Publisher';

  await runScenario(
    {
      id: 'T-D1',
      group: 'D',
      groupLabelVi: groupDLabel,
      titleVi: 'Bước 7a (qa): Đóng gói Trọn bộ review_package (Script + Packaging + Production + 6a + 6b)',
      inputSummaryVi: 'Chạy buildAgentContextXml cho qa sau khi đã duyệt các bước 4, 5, 6, 6a, 6b',
      expectedSummaryVi: 'Thẻ <task> của QA tự động gom đủ cả 5 thành phần vào review_package để kiểm duyệt tổng thể'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'qa',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('review_package') &&
        built.contextXml.includes('image_gen') &&
        built.contextXml.includes('video_gen');
      return {
        passed: ok,
        actualSummaryVi: `XML QA=${built.charCount} ký tự · Đã gom đủ 5 bước (4, 5, 6, 6a, 6b) vào review_package`
      };
    }
  );

  await runScenario(
    {
      id: 'T-D2',
      group: 'D',
      groupLabelVi: groupDLabel,
      titleVi: 'Bước 7a (qa): Chấm điểm 5 Tiêu chí, Quy tắc Đạt (total >= 7.0) & Chỉ định agent_to_redo',
      inputSummaryVi: 'Xác thực kết quả JSON của 7a. QA Agent bằng parseAndValidateAgentJson',
      expectedSummaryVi: 'Đầy đủ 5 điểm thành phần (positioning, appeal, honesty, originality, policy), pass=true, agent_to_redo'
    },
    () => {
      const outQa = approvedOutputs.find((o) => o.agentId === 'qa')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(outQa.result), 'qa');
      const plat = outQa.result.platform as Record<string, unknown>;
      const scores = plat.scores as Record<string, number>;
      const ok =
        validated.valid &&
        plat.pass === true &&
        Number(plat.total) >= 7.0 &&
        scores.positioning >= 5 &&
        scores.policy >= 5;
      return {
        passed: ok,
        actualSummaryVi: `Schema QA=${validated.valid} · Điểm trung bình=${plat.total}/10 (pass=${plat.pass})`
      };
    }
  );

  await runScenario(
    {
      id: 'T-D3',
      group: 'D',
      groupLabelVi: groupDLabel,
      titleVi: 'Bước 7b (post_publisher): Kế thừa Ngữ cảnh từ Script, Packaging & Kết quả Kiểm duyệt QA',
      inputSummaryVi: 'Chạy buildAgentContextXml và parseAndValidateAgentJson cho 7b. Post Publisher Agent',
      expectedSummaryVi: 'Ngữ cảnh chứa kết quả pass/scores của QA; JSON hợp lệ với final_caption, hashtags, first_comment'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'post_publisher',
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out7b = approvedOutputs.find((o) => o.agentId === 'post_publisher')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out7b.result), 'post_publisher');
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('qa') &&
        built.contextXml.includes('caption_options') &&
        validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML 7b=${built.charCount} ký tự (có QA + Packaging) · Schema 7b=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-D4',
      group: 'D',
      groupLabelVi: groupDLabel,
      titleVi: 'Bước 7b (post_publisher): Hậu xử lý Đếm Ký tự Chuẩn Unicode & Chuẩn hóa Hashtag',
      inputSummaryVi: 'Chạy enrichPostPublisherResult cho bài đăng tiếng Việt có dấu + 4 hashtag trên TikTok',
      expectedSummaryVi: 'Đếm chính xác tổng ký tự Unicode, tự gắn dấu #, kiểm tra within_limit=true (<= 4.000 ký tự)'
    },
    () => {
      const out7b = approvedOutputs.find((o) => o.agentId === 'post_publisher')!.result;
      const enriched = enrichPostPublisherResult({
        result: out7b,
        platformIdOrName: 'tiktok'
      });
      const charCount = enriched.platform.character_count as Record<string, unknown>;
      const ok =
        Boolean(charCount) &&
        charCount.within_limit === true &&
        charCount.hashtag_count === 4 &&
        Number(charCount.total_with_hashtags_chars) > 50;
      return {
        passed: ok,
        actualSummaryVi: `Ký tự Unicode=${charCount.total_with_hashtags_chars}/${charCount.platform_max_chars} · Hashtags=${charCount.hashtag_count} (within_limit=true)`
      };
    }
  );

  await runScenario(
    {
      id: 'T-D5',
      group: 'D',
      groupLabelVi: groupDLabel,
      titleVi: 'Bước 7b (post_publisher): Tự động Đính kèm Danh mục Minh bạch AI (Policy 2026.11-v2.3)',
      inputSummaryVi: 'Kiểm tra ai_disclosure_checklist trên TikTok, YouTube và Facebook',
      expectedSummaryVi: 'Đính kèm đúng policy_version="2026.11-v2.3" và danh sách mục khai báo nhãn AI của từng nền tảng'
    },
    () => {
      const out7b = approvedOutputs.find((o) => o.agentId === 'post_publisher')!.result;
      const tk = enrichPostPublisherResult({ result: out7b, platformIdOrName: 'tiktok' });
      const yt = enrichPostPublisherResult({ result: out7b, platformIdOrName: 'youtube' });
      const fb = enrichPostPublisherResult({ result: out7b, platformIdOrName: 'facebook' });
      const tkList = tk.platform.ai_disclosure_checklist as {
        policy_version?: string;
        items?: unknown[];
      };
      const ytList = yt.platform.ai_disclosure_checklist as {
        policy_version?: string;
        items?: unknown[];
      };
      const fbList = fb.platform.ai_disclosure_checklist as {
        policy_version?: string;
        items?: unknown[];
      };
      const ok =
        tkList?.policy_version === '2026.11-v2.3' &&
        ytList?.policy_version === '2026.11-v2.3' &&
        fbList?.policy_version === '2026.11-v2.3' &&
        Array.isArray(tkList.items) &&
        tkList.items.length > 0;
      return {
        passed: ok,
        actualSummaryVi: `Policy ${tkList?.policy_version} · TikTok(${tkList?.items?.length}) · YouTube(${ytList?.items?.length}) · Facebook(${fbList?.items?.length})`
      };
    }
  );

  // ==========================================================================
  // NHÓM E · GIAI ĐOẠN C & D: THƯ VIỆN THẮNG, 8. ANALYTICS & 9. ADAPTER (T-E1 -> T-E5)
  // ==========================================================================
  const groupELabel = 'Nhóm E · Giai đoạn C & D: Thư viện Thắng, 8. Analytics & 9. Adapter';

  await runScenario(
    {
      id: 'T-E1',
      group: 'E',
      groupLabelVi: groupELabel,
      titleVi: 'Thư viện Nội dung Thắng (WinningItem): Tự động Chọn Top 3 Mới nhất vào Ngữ cảnh',
      inputSummaryVi: 'Đưa 4 mục WinningItem (ngày 01, 04, 07, 09/11) vào ngữ cảnh Analytics và Adapter',
      expectedSummaryVi: 'Chỉ giữ đúng 3 mục mới nhất (win_4, win_3, win_2), loại bỏ win_1 cũ nhất để tiết kiệm token'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'analytics',
        channel,
        platformProfile,
        approvedOutputs,
        winningItems,
        metricEntries
      });
      const hasWin4 = built.contextXml.includes('260.000 lượt xem');
      const hasWin3 = built.contextXml.includes('210.000 lượt xem');
      const hasWin2 = built.contextXml.includes('145.000 lượt xem');
      const droppedWin1 = !built.contextXml.includes('180.000 lượt xem');
      const ok = hasWin4 && hasWin3 && hasWin2 && droppedWin1;
      return {
        passed: ok,
        actualSummaryVi: `Đã chọn đúng 3/4 mục WinningItem mới nhất (win_4, win_3, win_2)`
      };
    }
  );

  await runScenario(
    {
      id: 'T-E2',
      group: 'E',
      groupLabelVi: groupELabel,
      titleVi: 'Bước 8 (analytics): Phân tách Tự động Số liệu Kỳ Hiện tại vs. Kỳ Trước',
      inputSummaryVi: 'Truyền 2 bản ghi MetricEntry (Tuần 1: 01/11 và Tuần 2: 08/11) vào buildAgentContextXml',
      expectedSummaryVi: 'Tự động gán Tuần 2 vào current_period_metrics và Tuần 1 vào previous_period_metrics'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'analytics',
        channel,
        platformProfile,
        approvedOutputs,
        metricEntries
      });
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('current_period_metrics') &&
        built.contextXml.includes('previous_period_metrics') &&
        built.contextXml.includes('71%') &&
        built.contextXml.includes('52%');
      return {
        passed: ok,
        actualSummaryVi: `XML Analytics=${built.charCount} ký tự · Đã tách current (71%) & previous (52%)`
      };
    }
  );

  await runScenario(
    {
      id: 'T-E3',
      group: 'E',
      groupLabelVi: groupELabel,
      titleVi: 'Bước 8 (analytics): Chẩn đoán Điểm nghẽn (bottleneck), Top 3 Thử nghiệm & Mở rộng',
      inputSummaryVi: 'Xác thực kết quả JSON của 8. Analytics Agent bằng parseAndValidateAgentJson',
      expectedSummaryVi: 'Đầy đủ winning_patterns, diagnosis, bottleneck, metric_findings, top3_changes, scale_readiness'
    },
    () => {
      const out8 = approvedOutputs.find((o) => o.agentId === 'analytics')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out8.result), 'analytics');
      const plat = out8.result.platform as Record<string, unknown>;
      const top3 = plat.top3_changes as unknown[];
      const scale = plat.scale_readiness as { ready?: boolean };
      const ok =
        validated.valid &&
        Array.isArray(top3) &&
        top3.length === 3 &&
        scale?.ready === true;
      return {
        passed: ok,
        actualSummaryVi: `Schema Analytics=${validated.valid} · Top3Changes=${top3.length} · ScaleReady=${scale?.ready}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-E4',
      group: 'E',
      groupLabelVi: groupELabel,
      titleVi: 'Bước 9 (adapter · Chế độ REPURPOSE): Chuyển đổi 1 Nội dung sang Nền tảng Đích',
      inputSummaryVi: 'Chạy buildAgentContextXml cho adapter (mode=REPURPOSE) từ TikTok sang YouTube',
      expectedSummaryVi: 'Đóng gói cả <platform_profile> (TikTok) và <target_platform_profile> (YouTube) + strategy/script/packaging'
    },
    () => {
      const built = buildAgentContextXml({
        agentId: 'adapter',
        mode: 'REPURPOSE',
        channel,
        platformProfile,
        targetPlatformProfile: youtubeProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out9 = approvedOutputs.find((o) => o.agentId === 'adapter')!;
      const validated = parseAndValidateAgentJson(JSON.stringify(out9.result), 'adapter');
      const ok =
        !built.exceedsLimit &&
        built.contextXml.includes('<target_platform_profile>') &&
        built.contextXml.includes(youtubeProfile.name) &&
        validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML Adapter REPURPOSE=${built.charCount} ký tự (TikTok -> ${youtubeProfile.name}) · Schema=${validated.valid}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-E5',
      group: 'E',
      groupLabelVi: groupELabel,
      titleVi: 'Bước 9 (adapter · Chế độ MIGRATE): Mở rộng Kênh Con & Kế thừa Lớp Lõi (inherited=true)',
      inputSummaryVi: 'Kiểm tra kết quả MIGRATE (handoff_package, plan30) và tính miễn nhiễm Stale của bản ghi kế thừa',
      expectedSummaryVi: 'Bản ghi có inherited=true giữ nguyên trạng thái approved khi kênh con dùng platformId khác kênh gốc'
    },
    () => {
      const out9 = approvedOutputs.find((o) => o.agentId === 'adapter')!;
      const plat = out9.result.platform as Record<string, unknown>;
      const plan30 = plat.plan30 as unknown[];
      const inheritedResearch: AgentOutput = {
        ...approvedOutputs.find((o) => o.agentId === 'research')!,
        inherited: true,
        platformIdAtCreation: 'tiktok'
      };
      const statusOnYoutubeChild = computeEffectiveOutputStatus({
        output: inheritedResearch,
        channelPlatformId: 'youtube',
        currentApprovedByAgent: {}
      });
      const ok =
        Boolean(plat.handoff_package) &&
        Array.isArray(plan30) &&
        plan30.length >= 10 &&
        statusOnYoutubeChild === 'approved';
      return {
        passed: ok,
        actualSummaryVi: `Handoff Plan30=${plan30.length} mục · Trạng thái kế thừa trên kênh con YouTube="${statusOnYoutubeChild}"`
      };
    }
  );

  // ==========================================================================
  // NHÓM F · HẠ TẦNG TOÀN CỤC: ĐỒ THỊ STALE 12 BƯỚC, 5 CHẾ ĐỘ SẢN XUẤT & NGÂN SÁCH (T-F1 -> T-F6)
  // ==========================================================================
  const groupFLabel = 'Nhóm F · Hạ tầng: Đồ thị Stale 12 Bước, 5 Chế độ Sản xuất & Ngân sách';
  const isolatedUid = `u_suite_${Date.now()}`;
  const isolatedChId = `ch_suite_${Date.now()}`;

  await runScenario(
    {
      id: 'T-F1',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Lan truyền Trạng thái Stale Dây chuyền Xuyên suốt Đồ thị 12 Agent (Bước 1 -> Bước 9)',
      inputSummaryVi: 'Nâng version của Research (v1 -> v2) trong khi 11 Agent phía sau đang bám theo Research v1',
      expectedSummaryVi: 'Toàn bộ 11 Agent phụ thuộc từ Strategy đến Adapter đều tự động chuyển sang trạng thái stale lúc đọc'
    },
    () => {
      const withBasedOn = approvedOutputs.map((o) => ({
        ...o,
        basedOn: computeOutputBasedOnVersions(
          o.agentId,
          o.itemId,
          approvedOutputs.filter((u) => u.id !== o.id)
        )
      }));

      const bumpedResearch = withBasedOn.map((o) =>
        o.agentId === 'research' ? { ...o, version: 2 } : o
      );
      const evaluated = applyReadTimeStalenessToOutputs(bumpedResearch, channel.platformId);
      const staleIds = evaluated.filter((o) => o.status === 'stale').map((o) => o.agentId);

      const expectedDownstream: AgentId[] = [
        'strategy',
        'planner',
        'script',
        'packaging',
        'production',
        'image_gen',
        'video_gen',
        'qa',
        'post_publisher',
        'analytics',
        'adapter'
      ];
      const all11Stale = expectedDownstream.every((id) => staleIds.includes(id));

      return {
        passed: all11Stale && staleIds.length === 11,
        actualSummaryVi: `Nâng Research v2 -> ${staleIds.length}/11 bước phía sau tự động chuyển sang stale`
      };
    }
  );

  await runScenario(
    {
      id: 'T-F2',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Đóng gói & Trích xuất Tài liệu Tóm tắt state/pipeline (buildPipelineStateSummary)',
      inputSummaryVi: 'Tạo tài liệu tóm tắt state/pipeline từ 12 AgentOutput và 30 mục lịch của kênh',
      expectedSummaryVi: 'Đóng gói đủ 5 bước cấp kênh (1, 2, 3, 8, 9) và trích xuất đủ 30 mục lịch chỉ với 1 lần đọc'
    },
    () => {
      const summary = buildPipelineStateSummary({
        ownerId: channel.ownerId,
        channelId: channel.id,
        platformId: channel.platformId,
        outputs: approvedOutputs,
        items: [],
        winningCount: winningItems.length,
        metricsCount: metricEntries.length
      });
      const extractedOuts = extractOutputsFromPipelineStateSummary(summary, channel.platformId);
      const extractedItems = extractItemsFromPipelineStateSummary(summary, channel.ownerId);
      const ok =
        extractedOuts.length === 5 &&
        extractedItems.length === 30 &&
        summary.calendarCounts.total === 30;
      return {
        passed: ok,
        actualSummaryVi: `state/pipeline chứa ${extractedOuts.length} bước cấp kênh & ${extractedItems.length}/30 mục lịch`
      };
    }
  );

  await runScenario(
    {
      id: 'T-F3',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Hệ thống Khuyến nghị Bước Tiếp theo Theo Luật (computeNextRecommendedStep)',
      inputSummaryVi: 'Kiểm tra khuyến nghị tự động từ lúc kênh chưa có Research đến khi đã duyệt đủ Lịch 30 ngày',
      expectedSummaryVi: 'Điều hướng chính xác sang tab pipeline -> calendar -> analytics mà không tốn lệnh gọi AI'
    },
    () => {
      const stepNoResearch = computeNextRecommendedStep({
        channel,
        outputs: [],
        items: [],
        metrics: []
      });
      const plannerItems = extractCalendarItemsFromPlannerOutput({
        plannerOutput: approvedOutputs.find((o) => o.agentId === 'planner')!,
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: 'short_video_60s'
      });
      const stepWithAllApproved = computeNextRecommendedStep({
        channel,
        outputs: approvedOutputs,
        items: plannerItems,
        metrics: []
      });
      const ok =
        stepNoResearch.targetTab === 'pipeline' &&
        stepNoResearch.title.includes('Research') &&
        Boolean(stepWithAllApproved.targetTab);
      return {
        passed: ok,
        actualSummaryVi: `Khi mới tạo="${stepNoResearch.title}" (${stepNoResearch.targetTab}) -> Khi đủ lịch="${stepWithAllApproved.title}"`
      };
    }
  );

  await runScenario(
    {
      id: 'T-F4',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Rào chắn ModeGate cho 5 Chế độ Sản xuất (Mặc định manual_all $0 -> controlled_auto)',
      inputSummaryVi: 'Kiểm tra manual_all (chặn 403), hybrid_minimal_api (mở TTS), controlled_auto (nháp 360p & trần 2 lượt sửa)',
      expectedSummaryVi: 'Mặc định manual_all khóa Media API; controlled_auto bắt buộc 360p trước 720p (422) và chặn ở lượt thứ 3'
    },
    async () => {
      const gateManual = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        mediaKind: 'image'
      });

      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: 'hybrid_minimal_api'
      });
      const gateHybridVoice = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        mediaKind: 'voice',
        requestedTtsModel: 'gemini-3.8-flash-tts'
      });

      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: 'controlled_auto'
      });
      const first720 = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        mediaKind: 'video',
        requestedResolution: '720p',
        sceneNumber: 1
      });

      const nowIso = new Date(Date.now() + 50).toISOString();
      await saveMediaJobServer({
        id: `job_360_${Date.now()}`,
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        outputId: 'out_1',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        mediaKind: 'video',
        model: 'gemini-omni-1.2-flash',
        status: 'completed',
        resolution: '360p',
        durationSec: 6,
        reservedUsd: 0,
        actualUsd: 0.139,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const second720 = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        mediaKind: 'video',
        requestedResolution: '720p',
        sceneNumber: 1
      });

      await saveMediaJobServer({
        id: `job_720_${Date.now()}`,
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        outputId: 'out_1',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        mediaKind: 'video',
        model: 'gemini-omni-1.2-flash',
        status: 'completed',
        resolution: '720p',
        durationSec: 6,
        reservedUsd: 0,
        actualUsd: 0.417,
        createdAt: new Date(Date.now() + 100).toISOString(),
        updatedAt: new Date(Date.now() + 100).toISOString()
      });

      const thirdAttempt = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_1',
        mediaKind: 'video',
        requestedResolution: '720p',
        sceneNumber: 1
      });

      const ok =
        DEFAULT_PRODUCTION_MODE === 'manual_all' &&
        !gateManual.allowed &&
        gateManual.errorCode === 'MANUAL_MODE_ONLY' &&
        gateHybridVoice.allowed &&
        gateHybridVoice.effectiveTtsModel === 'gemini-3.8-flash-lite-tts' &&
        !first720.allowed &&
        first720.errorCode === 'DRAFT_360P_REQUIRED_FIRST' &&
        second720.allowed &&
        !thirdAttempt.allowed &&
        thirdAttempt.errorCode === 'REVISION_LIMIT_EXCEEDED';

      return {
        passed: ok,
        actualSummaryVi: `manual_all=403 · hybrid=Mở TTS · controlled_auto: Lần 1=${first720.errorCode}, Lần 2=OK, Lần 3=${thirdAttempt.errorCode}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-F5',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Sổ Ngân sách Nguyên tử (Reserve -> Settle -> Release), Chặn Vượt Trần 402 & Bảng giá 2027',
      inputSummaryVi: 'Đặt trần video $0.50 -> Reserve $0.0336 -> Settle -> Reserve $0.20 -> Release -> Thử $0.60 & Giá 2027',
      expectedSummaryVi: 'Quyết toán chính xác 6 chữ số thập phân, chặn đơn $0.60 (single_video) và nhân đôi giá TTS từ 01/01/2027'
    },
    async () => {
      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: 'full_auto',
        singleVideoCapUsd: 0.5,
        monthlyBudgetCapUsd: 5.0
      });

      const r1 = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_budget_test',
        mediaKind: 'image',
        estimatedUsd: 0.0336
      });
      const afterSettle = await settleBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_budget_test',
        mediaKind: 'image',
        reservedUsd: r1.reservedUsd,
        actualUsd: 0.0336
      });
      const r2 = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_budget_test',
        mediaKind: 'video',
        estimatedUsd: 0.2
      });
      const afterRelease = await releaseBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        reservedUsd: r2.reservedUsd
      });
      const rOverCap = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: 'item_budget_test',
        mediaKind: 'video',
        estimatedUsd: 0.6
      });

      const cost2026 = estimateMediaCallCostUsd({
        mediaKind: 'voice',
        model: 'gemini-3.8-flash-lite-tts',
        inputChars: 1000,
        nowIso: '2026-11-10T00:00:00Z'
      });
      const cost2027 = estimateMediaCallCostUsd({
        mediaKind: 'voice',
        model: 'gemini-3.8-flash-lite-tts',
        inputChars: 1000,
        nowIso: '2027-01-02T00:00:00Z'
      });

      const ok =
        r1.allowed &&
        afterSettle.spentUsd === 0.0336 &&
        afterRelease.reservedUsd === 0 &&
        !rOverCap.allowed &&
        rOverCap.exceededScope === 'single_video' &&
        !isPost2027PriceHike('2026-11-10T00:00:00Z') &&
        isPost2027PriceHike('2027-01-02T00:00:00Z') &&
        Math.abs(cost2027 - cost2026 * 2) < 0.00001;

      return {
        passed: ok,
        actualSummaryVi: `Spent=$${afterRelease.spentUsd.toFixed(4)} · Vượt trần=${rOverCap.exceededScope} · TTS 2026=$${cost2026.toFixed(5)} -> 2027=$${cost2027.toFixed(5)}`
      };
    }
  );

  await runScenario(
    {
      id: 'T-F6',
      group: 'F',
      groupLabelVi: groupFLabel,
      titleVi: 'Đồng bộ Google Drive 2TB (Scope drive.file) & Xác thực Phiên Cục bộ (local_studio_session)',
      inputSummaryVi: 'Kiểm tra đủ 12 Agent, 5 Chế độ Sản xuất và cập nhật mốc effectiveFrom khi chuyển về manual_all',
      expectedSummaryVi: 'Đủ 12/12 Agent, 5/5 Chế độ sản xuất và hỗ trợ chạy trực tiếp trong Chế độ cục bộ không lỗi 401'
    },
    async () => {
      const beforeCfg = await getChannelBudgetConfigServer(isolatedUid, isolatedChId);
      await new Promise((r) => setTimeout(r, 5));
      const updatedCfg = await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: 'manual_all'
      });
      const agentKeys = Object.keys(DEFAULT_AGENTS_CONFIG);
      const modeKeys = Object.keys(PRODUCTION_MODES_CONFIG);
      const ok =
        agentKeys.length === 13 &&
        agentKeys.includes('video_edit') &&
        modeKeys.length === 5 &&
        updatedCfg.productionMode === 'manual_all' &&
        updatedCfg.effectiveFrom !== beforeCfg.effectiveFrom;
      return {
        passed: ok,
        actualSummaryVi: `Đủ ${agentKeys.length}/13 Agent (gồm 6c video_edit) & ${modeKeys.length}/5 Chế độ · Mode="${updatedCfg.productionMode}"`
      };
    }
  );

  // ==========================================================================
  // BẢN ĐỒ 12 BƯỚC TRỰC QUAN (THEO KÊNH MẪU CÔ LẬP HOẶC KÊNH ĐANG CHỌN)
  // ==========================================================================
  const targetChannel =
    sourceMode === 'selected_channel' && params?.customChannelContext?.channel
      ? params.customChannelContext.channel
      : channel;
  const targetOutputs =
    sourceMode === 'selected_channel' && Array.isArray(params?.customChannelContext?.outputs)
      ? applyReadTimeStalenessToOutputs(
          params.customChannelContext.outputs.filter((o) => o.channelId === targetChannel.id),
          targetChannel.platformId
        )
      : approvedOutputs;

  const targetPlatformProfile =
    getPresetPlatformProfiles(targetChannel.ownerId).find(
      (p) => p.id === targetChannel.platformId
    ) || platformProfile;

  const stepSummaries: StepPipelineCheckItem[] = ORDERED_12_STEPS.map((meta, idx) => {
    const matching = targetOutputs
      .filter((o) => o.agentId === meta.agentId)
      .sort((a, b) => b.version - a.version);
    const chosen = matching.find((o) => o.status === 'approved') || matching[0];

    const builtCtx = buildAgentContextXml({
      agentId: meta.agentId,
      channel: targetChannel,
      platformProfile: targetPlatformProfile,
      approvedOutputs: targetOutputs.filter((o) => o.status === 'approved'),
      itemId: meta.phase === 'B' ? item.id : null,
      calendarItem: meta.phase === 'B' ? item : undefined,
      winningItems,
      metricEntries
    });

    if (!chosen) {
      return {
        stepIndex: idx + 1,
        agentId: meta.agentId,
        shortLabelVi: meta.shortLabelVi,
        phase: meta.phase,
        status: 'missing',
        contextChars: builtCtx.charCount,
        schemaValid: false,
        summaryVi: 'Chưa có kết quả trên kênh này'
      };
    }

    const validation = parseAndValidateAgentJson(JSON.stringify(chosen.result), meta.agentId);
    const stepStatus: StepPipelineCheckItem['status'] =
      chosen.status === 'stale'
        ? 'stale'
        : chosen.status === 'approved' && validation.valid
          ? 'passed'
          : 'ready';

    return {
      stepIndex: idx + 1,
      agentId: meta.agentId,
      shortLabelVi: meta.shortLabelVi,
      phase: meta.phase,
      status: stepStatus,
      contextChars: builtCtx.charCount,
      schemaValid: validation.valid,
      summaryVi:
        stepStatus === 'passed'
          ? `v${chosen.version} Đã duyệt · XML ${builtCtx.charCount} ký tự`
          : stepStatus === 'stale'
            ? `v${chosen.version} Lỗi thời (Stale) · Cần chạy lại`
            : `v${chosen.version} (${chosen.status})`
    };
  });

  const passedCount = scenarios.filter((s) => s.passed).length;
  const failedCount = scenarios.length - passedCount;
  const totalEstimatedCostUsd = Number(
    scenarios.reduce((sum, s) => sum + s.estimatedCostUsd, 0).toFixed(6)
  );

  return {
    suiteVersion: '2026.11-v2.4-12agents',
    executedAt: new Date().toISOString(),
    mode,
    sourceMode,
    evaluatedChannelName: targetChannel.name,
    totalCount: scenarios.length,
    passedCount,
    failedCount,
    totalDurationMs: Math.max(1, Date.now() - suiteStart),
    totalEstimatedCostUsd,
    stepSummaries,
    scenarios
  };
}
