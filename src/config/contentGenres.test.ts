import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CONTENT_GENRE_IDS,
  buildContentGenreBlueprintForAgent,
  CONTENT_GENRE_PRESETS,
  EXPLICIT_CONTENT_GENRE_IDS,
  GENRE_AWARE_AGENT_IDS,
  getScriptPartLabelsForGenre,
  inferContentGenreFromProfile,
  normalizeContentGenreId,
  resolveEffectiveContentGenre
} from './contentGenres.config';
import { DEFAULT_AGENTS_CONFIG } from './agents.config';
import { OPTIMIZATION_CONSTANTS } from './optimization.config';
import { getAgentResponseSchema } from '../server/schemas';
import {
  buildAgentContextXml,
  createDefaultChannelProfile,
  extractCalendarItemsFromPlannerOutput
} from '../utils/contextBuilder';
import {
  migrateCalendarItemInMemory,
  migrateChannelInMemory
} from '../lib/data/schemas';
import {
  AgentOutput,
  CalendarItem,
  Channel,
  PlatformProfile
} from '../types/domain';

const TEST_PLATFORM: PlatformProfile = {
  id: 'tiktok',
  ownerId: 'uid_test',
  name: 'TikTok',
  icon: '🎵',
  channelTypes: ['Video ngắn'],
  formats: [
    {
      id: 'short_video_9_16',
      name: 'Video ngắn 9:16',
      spec: '9:16 · 30-60 giây'
    }
  ],
  distribution: 'Đề xuất theo tỷ lệ xem hết và tương tác',
  hookGuidelines: 'Giữ chân 3 giây đầu',
  keyMetrics: [{ id: 'views', label: 'Lượt xem', hint: 'Tổng lượt xem' }],
  restrictions: 'Không vi phạm bản quyền',
  ctaMechanisms: 'CTA tự nhiên cuối video',
  monetization: 'Affiliate & booking',
  lastCheckedAt: null,
  sources: [],
  needsVerification: false,
  updatedAt: '2026-01-01T00:00:00.000Z'
};

function makeChannel(overrides?: Partial<Channel['profile']>): Channel {
  return {
    id: 'ch_test_genre',
    ownerId: 'uid_test',
    name: 'Kênh Test Thể Loại',
    platformId: 'tiktok',
    channelType: 'Video ngắn',
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Tiểu phẩm hài công sở và tình huống POV',
      audience: 'Nhân viên văn phòng 22-35 tuổi',
      goals90d: 'Tăng tương tác bình luận & theo dõi tự nhiên',
      tone: 'Hài hước sắc bén, gần gũi đời thực',
      ...overrides
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

function makeItem(overrides?: Partial<CalendarItem>): CalendarItem {
  return {
    id: 'item_test_d1',
    ownerId: 'uid_test',
    channelId: 'ch_test_genre',
    day: 1,
    topic: 'Sếp bảo họp nhanh 5 phút nhưng kéo dài 2 tiếng',
    formatId: 'short_video_9_16',
    goal: 'giữ chân',
    pillar: 'Tình huống công sở',
    origin: 'planner',
    status: 'idea',
    publishedAt: null,
    publishedUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

test('normalizeContentGenreId recognizes canonical IDs and Vietnamese/English aliases', () => {
  for (const id of ALL_CONTENT_GENRE_IDS) {
    assert.equal(normalizeContentGenreId(id), id);
  }
  assert.equal(normalizeContentGenreId('phim ngắn POV'), 'short_film_drama');
  assert.equal(normalizeContentGenreId('Mẹo vặt nhanh'), 'tips_howto');
  assert.equal(normalizeContentGenreId('Kể chuyện lịch sử'), 'storytelling_doc');
  assert.equal(normalizeContentGenreId('Review công nghệ'), 'product_review');
  assert.equal(normalizeContentGenreId('Vlog đời sống'), 'vlog_lifestyle');
  assert.equal(normalizeContentGenreId(''), undefined);
  assert.equal(normalizeContentGenreId(null), undefined);
  assert.equal(normalizeContentGenreId('unknown_random_tag'), undefined);
});

test('inferContentGenreFromProfile detects genre from niche & tone for legacy channels', () => {
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Phim ngắn tình huống gia đình', tone: 'cảm xúc' }).genreId,
    'short_film_drama'
  );
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Mẹo vặt nhà bếp & hướng dẫn nấu nhanh', tone: 'gọn' }).genreId,
    'tips_howto'
  );
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Kể chuyện lịch sử bí ẩn', tone: 'trầm lắng' }).genreId,
    'storytelling_doc'
  );
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Review đồ công nghệ so sánh sản phẩm', tone: 'thẳng thắn' }).genreId,
    'product_review'
  );
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Vlog đời sống một ngày ở Sài Gòn', tone: 'gần gũi' }).genreId,
    'vlog_lifestyle'
  );
  assert.equal(
    inferContentGenreFromProfile({ niche: 'Nội dung tổng hợp', tone: 'trung lập' }).genreId,
    'auto_from_profile'
  );
});

test('resolveEffectiveContentGenre enforces item override > channel default > inferred > fallback', () => {
  const filmChannel = makeChannel({
    contentGenre: 'short_film_drama',
    contentGenreNotes: 'Mỗi tập kết bằng cú lật hài hước, không bán hàng.'
  });

  // 1. Item override wins over channel default
  const overridden = resolveEffectiveContentGenre({
    channel: filmChannel,
    calendarItem: makeItem({ contentGenre: 'tips_howto' })
  });
  assert.equal(overridden.genreId, 'tips_howto');
  assert.equal(overridden.source, 'item_override');
  assert.equal(overridden.isItemOverride, true);
  assert.equal(overridden.channelDefaultGenreId, 'short_film_drama');
  assert.equal(overridden.customNotes, 'Mỗi tập kết bằng cú lật hài hước, không bán hàng.');

  // 2. Channel default applies when item has no override
  const inherited = resolveEffectiveContentGenre({
    channel: filmChannel,
    calendarItem: makeItem({ contentGenre: undefined })
  });
  assert.equal(inherited.genreId, 'short_film_drama');
  assert.equal(inherited.source, 'channel_default');
  assert.equal(inherited.isItemOverride, false);

  // 3. Legacy channel with auto_from_profile infers from niche/tone
  const legacyFilmChannel = makeChannel({
    contentGenre: 'auto_from_profile',
    niche: 'Tiểu phẩm POV công sở hài hước'
  });
  const inferred = resolveEffectiveContentGenre({
    channel: legacyFilmChannel,
    calendarItem: makeItem()
  });
  assert.equal(inferred.genreId, 'short_film_drama');
  assert.equal(inferred.source, 'inferred_from_profile');
  assert.equal(inferred.isItemOverride, false);

  // 4. Neutral channel falls back safely to auto_from_profile
  const neutralChannel = makeChannel({
    contentGenre: 'auto_from_profile',
    niche: 'Chia sẻ linh tinh',
    tone: 'Bình thường'
  });
  const fallback = resolveEffectiveContentGenre({
    channel: neutralChannel,
    calendarItem: makeItem()
  });
  assert.equal(fallback.genreId, 'auto_from_profile');
  assert.equal(fallback.source, 'auto_fallback');
});

test('buildContentGenreBlueprintForAgent covers all 12 genre-aware agents and excludes analytics', () => {
  const channel = makeChannel({
    contentGenre: 'short_film_drama',
    contentGenreNotes: 'Luôn có 2 nhân vật đối thoại'
  });

  assert.equal(GENRE_AWARE_AGENT_IDS.length, 12);
  for (const agentId of GENRE_AWARE_AGENT_IDS) {
    const bp = buildContentGenreBlueprintForAgent({ agentId, channel });
    assert.ok(bp, `Expected blueprint for ${agentId}`);
    assert.equal(bp.genre_id, 'short_film_drama');
    assert.equal(bp.default_script_mode, 'dialogue_screenplay');
    assert.equal(bp.channel_custom_genre_notes, 'Luôn có 2 nhân vật đối thoại');
  }

  const analyticsBp = buildContentGenreBlueprintForAgent({ agentId: 'analytics', channel });
  assert.equal(analyticsBp, null);

  // Verify script blueprint has full part semantics and QA blueprint has rubric overrides
  const scriptBp = buildContentGenreBlueprintForAgent({ agentId: 'script', channel });
  assert.ok(scriptBp && typeof scriptBp.script_part_semantics === 'object');
  const qaBp = buildContentGenreBlueprintForAgent({ agentId: 'qa', channel });
  assert.ok(qaBp && typeof qaBp.qa_rubric_overrides === 'string');
});

test('buildAgentContextXml injects <content_genre_blueprint> and core channel orientation into script, packaging, production, qa', () => {
  const channel = makeChannel({
    contentGenre: 'short_film_drama',
    contentGenreNotes: 'Không nhét CTA bán hàng cuối tập'
  });
  const item = makeItem();

  const approvedScript: AgentOutput = {
    id: 'out_script_v1',
    ownerId: 'uid_test',
    channelId: channel.id,
    itemId: item.id,
    agentId: 'script',
    version: 1,
    status: 'approved',
    result: {
      core: {
        content_genre: 'short_film_drama',
        script_mode: 'dialogue_screenplay',
        key_message: 'Cuộc họp 5 phút không bao giờ là 5 phút',
        story_beats: ['Sếp gọi họp nhanh', 'Đồng hồ nhảy 2 tiếng'],
        evidence: ['Cốc cà phê nguội ngắt trên bàn']
      },
      platform: {
        hooks: ['Em ơi họp đúng 5 phút thôi nhé!'],
        script: {
          hook: 'Sếp vẫy tay gọi họp 5 phút',
          problem: 'Nam vừa định đi ăn trưa',
          main: 'Sếp mở slide thứ 48',
          climax: 'Sếp bảo phần chính bắt đầu từ slide sau',
          cta: 'Sếp bạn có hay nói câu này không?'
        },
        dialogue_lines: [
          {
            scene_no: 'SC01',
            speaker_code: 'CHAR_01',
            speaker_name: 'Sếp Hùng',
            emotion_tone: 'Tươi cười vội vã',
            stage_direction: 'Cầm cốc cà phê chỉ vào phòng họp',
            line_vi: 'Nam ơi vào họp nhanh đúng 5 phút thôi em!'
          },
          {
            scene_no: 'SC02',
            speaker_code: 'CHAR_02',
            speaker_name: 'Nam',
            emotion_tone: 'Chết lặng',
            stage_direction: 'Nhìn đồng hồ đã 14:00, bụng réo',
            line_vi: 'Dạ... 5 phút của sếp sao dài bằng cả buổi chiều vậy ạ?'
          }
        ],
        voiceover_clean:
          'Nam ơi vào họp nhanh đúng 5 phút thôi em! Dạ, 5 phút của sếp sao dài bằng cả buổi chiều vậy ạ?',
        on_screen_captions: ['Họp 5 phút (nhưng là 5 phút của sếp)'],
        format_id: 'short_video_9_16'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    contextSent: '',
    inherited: false,
    notes: '',
    approvedAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z'
  };

  for (const agentId of ['script', 'packaging', 'production', 'qa'] as const) {
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile: TEST_PLATFORM,
      approvedOutputs: [approvedScript],
      itemId: item.id,
      calendarItem: item
    });
    assert.match(built.contextXml, /<content_genre_blueprint>/, `${agentId} missing genre blueprint`);
    assert.match(built.contextXml, /"genre_id":\s*"short_film_drama"/, `${agentId} wrong genre_id`);
    assert.match(
      built.contextXml,
      /"niche":\s*"Tiểu phẩm hài công sở và tình huống POV"/,
      `${agentId} missing core channel niche`
    );
    assert.match(
      built.contextXml,
      /"tone":\s*"Hài hước sắc bén, gần gũi đời thực"/,
      `${agentId} missing core channel tone`
    );
  }

  // Verify dialogue_lines is projected downstream to production, image_gen, video_gen, video_edit
  for (const downstreamId of ['production', 'image_gen', 'video_gen', 'video_edit'] as const) {
    const built = buildAgentContextXml({
      agentId: downstreamId,
      channel,
      platformProfile: TEST_PLATFORM,
      approvedOutputs: [approvedScript],
      itemId: item.id,
      calendarItem: item
    });
    assert.match(
      built.contextXml,
      /"dialogue_lines"/,
      `${downstreamId} should receive dialogue_lines from approved script`
    );
    assert.match(
      built.contextXml,
      /CHAR_01/,
      `${downstreamId} should preserve speaker_code CHAR_01`
    );
  }

  // Verify item-level genre override changes blueprint inside context XML
  const tipsItem = makeItem({ contentGenre: 'tips_howto' });
  const overriddenBuilt = buildAgentContextXml({
    agentId: 'script',
    channel,
    platformProfile: TEST_PLATFORM,
    approvedOutputs: [],
    itemId: tipsItem.id,
    calendarItem: tipsItem
  });
  assert.match(overriddenBuilt.contextXml, /"genre_id":\s*"tips_howto"/);
  assert.match(overriddenBuilt.contextXml, /"resolution_source":\s*"item_override"/);
});

test('Agent response schemas remain backward-compatible while supporting genre & dialogue_lines', () => {
  const scriptSchema = getAgentResponseSchema('script', 'standard') as Record<string, any>;
  assert.ok(scriptSchema);
  assert.deepEqual(scriptSchema.properties.core.required, [
    'key_message',
    'content_genre',
    'script_mode',
    'story_beats',
    'evidence'
  ]);
  assert.ok(scriptSchema.properties.core.properties.content_genre);
  assert.ok(scriptSchema.properties.core.properties.script_mode);

  assert.deepEqual(scriptSchema.properties.platform.required, [
    'hooks',
    'script',
    'voiceover_clean',
    'on_screen_captions',
    'format_id'
  ]);
  assert.ok(scriptSchema.properties.platform.properties.dialogue_lines);
  assert.ok(scriptSchema.properties.platform.properties.voiceover_clean);

  const plannerSchema = getAgentResponseSchema('planner', 'standard') as Record<string, any>;
  assert.ok(plannerSchema.properties.core.properties.ideas.items.properties.content_genre);
  assert.ok(plannerSchema.properties.platform.properties.calendar.items.properties.content_genre);
});

test('extractCalendarItemsFromPlannerOutput and data migrations preserve contentGenre safely', () => {
  const plannerOutput: AgentOutput = {
    id: 'out_planner_v1',
    ownerId: 'uid_test',
    channelId: 'ch_test_genre',
    itemId: null,
    agentId: 'planner',
    version: 1,
    status: 'approved',
    result: {
      core: {
        ideas: [
          {
            id: 'IDEA_01',
            title: 'Tập 1: Họp 5 phút',
            pillar: 'Công sở',
            goal: 'giữ chân',
            content_genre: 'short_film_drama'
          },
          {
            id: 'IDEA_02',
            title: '3 mẹo từ chối họp thừa lịch sự',
            pillar: 'Kỹ năng',
            goal: 'tiếp cận',
            content_genre: 'tips_howto'
          }
        ]
      },
      platform: {
        calendar: [
          {
            day: 1,
            idea_id: 'IDEA_01',
            topic: 'Tập 1: Họp 5 phút',
            format_id: 'short_video_9_16',
            goal: 'giữ chân',
            pillar: 'Công sở',
            content_genre: 'short_film_drama'
          },
          {
            day: 2,
            idea_id: 'IDEA_02',
            topic: '3 mẹo từ chối họp thừa lịch sự',
            format_id: 'short_video_9_16',
            goal: 'tiếp cận',
            pillar: 'Kỹ năng'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    contextSent: '',
    inherited: false,
    notes: '',
    approvedAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z'
  };

  const items = extractCalendarItemsFromPlannerOutput({
    channelId: 'ch_test_genre',
    ownerId: 'uid_test',
    plannerOutput,
    defaultFormatId: 'short_video_9_16'
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].contentGenre, 'short_film_drama');
  assert.equal(items[1].contentGenre, 'tips_howto');

  // Verify in-memory migration preserves valid contentGenre & drops unknown garbage
  const migratedChannel = migrateChannelInMemory(
    {
      id: 'ch_1',
      name: 'Test',
      platformId: 'tiktok',
      profile: {
        niche: 'Test',
        contentGenre: 'product_review',
        contentGenreNotes: 'Luôn test pin thực tế'
      }
    },
    'uid_1'
  );
  assert.equal(migratedChannel.profile.contentGenre, 'product_review');
  assert.equal(migratedChannel.profile.contentGenreNotes, 'Luôn test pin thực tế');

  const migratedItem = migrateCalendarItemInMemory(
    {
      id: 'item_1',
      channelId: 'ch_1',
      day: 1,
      topic: 'So sánh 2 máy ảnh',
      contentGenre: 'product_review'
    },
    'uid_1'
  );
  assert.equal(migratedItem.contentGenre, 'product_review');

  const migratedLegacyItem = migrateCalendarItemInMemory(
    {
      id: 'item_2',
      channelId: 'ch_1',
      day: 2,
      topic: 'Bài cũ không có thể loại',
      contentGenre: 'invalid_garbage'
    },
    'uid_1'
  );
  assert.equal(migratedLegacyItem.contentGenre, undefined);
});

test('System prompts and labels cover every explicit genre cleanly', () => {
  assert.equal(OPTIMIZATION_CONSTANTS.SYSTEM_INSTRUCTION_VERSION, 'v8-precision-craft');
  for (const gid of EXPLICIT_CONTENT_GENRE_IDS) {
    const labels = getScriptPartLabelsForGenre(gid);
    assert.ok(labels.hook && labels.problem && labels.main && labels.climax && labels.cta && labels.evidence);
    assert.ok(CONTENT_GENRE_PRESETS[gid].labelVi.length > 5);
  }
  for (const agentId of GENRE_AWARE_AGENT_IDS) {
    assert.match(
      DEFAULT_AGENTS_CONFIG[agentId].systemInstruction,
      /content_genre_blueprint/,
      `Agent ${agentId} systemInstruction must reference <content_genre_blueprint>`
    );
  }
});
