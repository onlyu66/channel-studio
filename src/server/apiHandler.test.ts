import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createApiRouter } from './apiHandler';
import { AgentId, AgentOutput, CalendarItem, MetricEntry, WinningItem } from '../types/domain';

async function startTestServer(options: Parameters<typeof createApiRouter>[0]) {
  const app = express();
  app.use(express.json());
  const { router, runtimeConfig } = createApiRouter(options);
  app.use('/api', router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    runtimeConfig,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      })
  };
}

const mockTokenVerifier = async (token: string) => {
  if (token === 'valid_allowed_token') {
    return { uid: 'u_allowed', email: 'ngoclinhthai8@gmail.com', emailVerified: true };
  }
  if (token === 'valid_unauthorized_email_token') {
    return { uid: 'u_other', email: 'stranger@example.com', emailVerified: true };
  }
  if (token === 'unverified_email_token') {
    return { uid: 'u_spoof', email: 'ngoclinhthai8@gmail.com', emailVerified: false };
  }
  throw new Error('Invalid JWT');
};

const validResearchJson = JSON.stringify({
  core: {
    niche_summary: 'Tóm tắt ngách kiểm thử',
    audience_pain_points: ['Đau 1', 'Đau 2'],
    content_angles: [
      { title: 'Góc 1', why_it_works: 'Lý do 1', suggested_format_id: 'reels' }
    ]
  },
  platform: {
    competitors: [
      { name: 'Đối thủ A', url: 'https://example.com', format: 'reels', frequency: '3 bài/tuần', what_works: 'Hook nhanh', gap: 'Thiếu chiều sâu' }
    ],
    format_trends: ['Xu hướng phụ đề lớn']
  },
  assumptions: ['Giả định 1'],
  verify_next: ['Kiểm chứng 1'],
  sources: []
});

test('T11: Unauthenticated requests return 401 and unauthorized emails return 403', async () => {
  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async () => ({ text: validResearchJson, groundingSources: [] })
  });

  try {
    // 1. Không gửi token -> 401
    const resNoAuth = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'research', contextXml: '<task>test</task>' })
    });
    assert.equal(resNoAuth.status, 401);
    const bodyNoAuth = (await resNoAuth.json()) as { code: string; error: string };
    assert.equal(bodyNoAuth.code, 'UNAUTHENTICATED');

    // 2. Email ngoài danh sách ALLOWED_EMAILS -> 403 "Tài khoản chưa được cấp quyền"
    const resForbidden = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_unauthorized_email_token'
      },
      body: JSON.stringify({ agentId: 'research', contextXml: '<task>test</task>' })
    });
    assert.equal(resForbidden.status, 403);
    const bodyForbidden = (await resForbidden.json()) as { code: string; error: string };
    assert.equal(bodyForbidden.code, 'FORBIDDEN_EMAIL');
    assert.equal(bodyForbidden.error, 'Tài khoản chưa được cấp quyền');

    // 3. Email hợp lệ -> 200
    const resAllowed = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_allowed_token'
      },
      body: JSON.stringify({ agentId: 'research', contextXml: '<task>test</task>' })
    });
    assert.equal(resAllowed.status, 200);
  } finally {
    await srv.close();
  }
});

test('T12: DAILY_RUN_LIMIT=2 blocks the 3rd run with a clear Vietnamese message', async () => {
  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async () => ({ text: validResearchJson, groundingSources: [] }),
    initialConfig: { dailyRunLimit: 2 }
  });

  try {
    const runOnce = () =>
      fetch(`${srv.baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid_allowed_token'
        },
        body: JSON.stringify({ agentId: 'research', contextXml: '<task>test</task>' })
      });

    const r1 = await runOnce();
    assert.equal(r1.status, 200);

    const r2 = await runOnce();
    assert.equal(r2.status, 200);

    // Lượt thứ 3 bị chặn với HTTP 429 và thông báo tiếng Việt
    const r3 = await runOnce();
    assert.equal(r3.status, 429);
    const body3 = (await r3.json()) as { error: string; errorType: string };
    assert.equal(body3.errorType, 'DAILY_LIMIT_EXCEEDED');
    assert.ok(body3.error.includes('Đã đạt giới hạn lượt chạy trong ngày (2/2 lượt)'));
  } finally {
    await srv.close();
  }
});

test('T13: Invalid JSON triggers automatic 1-time retry; if still invalid returns 422 with Vietnamese error and retryable=true', async () => {
  let callCount = 0;
  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async () => {
      callCount += 1;
      return {
        text: 'Đây không phải JSON hợp lệ { broken',
        groundingSources: []
      };
    }
  });

  try {
    const res = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_allowed_token'
      },
      body: JSON.stringify({ agentId: 'research', contextXml: '<task>test</task>' })
    });

    assert.equal(res.status, 422);
    // Đã tự động thử lại 1 lần (tổng cộng 2 lần gọi model cho 1 lần bấm Chạy)
    assert.equal(callCount, 2);

    const body = (await res.json()) as {
      error: string;
      errorType: string;
      jsonRetried: boolean;
      retryable: boolean;
    };
    assert.equal(body.errorType, 'INVALID_JSON');
    assert.equal(body.jsonRetried, true);
    assert.equal(body.retryable, true);
    assert.ok(body.error.includes('Đầu ra JSON từ mô hình không hợp lệ sau khi đã tự động thử lại 1 lần'));

    // Kiểm tra chỉ tính 1 lượt chạy cho người dùng dù có retry tự động
    const statusRes = await fetch(`${srv.baseUrl}/api/status`, {
      headers: { Authorization: 'Bearer valid_allowed_token' }
    });
    const statusBody = (await statusRes.json()) as { userDailyRuns: number };
    assert.equal(statusBody.userDailyRuns, 1);
  } finally {
    await srv.close();
  }
});

test('Server-side Autocomplete Search API (/api/search/sync & /api/search/options): paginates 20 items, filters by keyword, and resolves selectedOption', async () => {
  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async () => ({ text: validResearchJson, groundingSources: [] })
  });

  try {
    const nowIso = '2026-11-04T11:00:00.000Z';
    const items = Array.from({ length: 28 }, (_, idx) => {
      const day = idx + 1;
      return {
        id: `cal_item_${day}`,
        ownerId: 'local',
        channelId: 'ch_initial_1',
        day,
        topic: day === 24 ? 'Bí quyết giữ chân khán giả trên Reels' : `Bài đăng lịch ngày ${day}`,
        formatId: 'reels',
        goal: 'tiếp cận',
        pillar: 'Tăng trưởng kênh',
        origin: 'planner',
        status: 'idea',
        publishedAt: null,
        publishedUrl: null,
        createdAt: nowIso,
        updatedAt: nowIso
      };
    });

    const syncRes = await fetch(`${srv.baseUrl}/api/search/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    assert.equal(syncRes.status, 200);
    const syncBody = (await syncRes.json()) as { ok: boolean; counts: { items: number } };
    assert.equal(syncBody.ok, true);
    assert.equal(syncBody.counts.items, 28);

    // Page 1 returns 20 items, hasMore=true, and resolves selectedOption for cal_item_24 (which is on page 2)
    const p1Res = await fetch(
      `${srv.baseUrl}/api/search/options?entity=calendar_items&channelId=ch_initial_1&page=1&limit=20&selectedValue=cal_item_24`
    );
    assert.equal(p1Res.status, 200);
    const p1Body = (await p1Res.json()) as {
      items: Array<{ value: string; label: string }>;
      total: number;
      hasMore: boolean;
      selectedOption: { value: string; label: string } | null;
    };
    assert.equal(p1Body.items.length, 20);
    assert.equal(p1Body.total, 28);
    assert.equal(p1Body.hasMore, true);
    assert.equal(p1Body.selectedOption?.value, 'cal_item_24');
    assert.equal(p1Body.selectedOption?.label, 'Ngày 24: Bí quyết giữ chân khán giả trên Reels');

    // Page 2 returns remaining 8 items, hasMore=false
    const p2Res = await fetch(
      `${srv.baseUrl}/api/search/options?entity=calendar_items&channelId=ch_initial_1&page=2&limit=20`
    );
    const p2Body = (await p2Res.json()) as { items: unknown[]; hasMore: boolean };
    assert.equal(p2Body.items.length, 8);
    assert.equal(p2Body.hasMore, false);

    // Keyword search filters server-side (accent-insensitive)
    const searchRes = await fetch(
      `${srv.baseUrl}/api/search/options?entity=calendar_items&channelId=ch_initial_1&q=giu+chan+khan+gia`
    );
    const searchBody = (await searchRes.json()) as {
      items: Array<{ value: string }>;
      total: number;
    };
    assert.equal(searchBody.total, 1);
    assert.equal(searchBody.items[0].value, 'cal_item_24');
  } finally {
    await srv.close();
  }
});

test('O3, O4, O5, O6, O7, O8, O10: Single-flight lock, result reuse, MAX_TOKENS 1.5x retry, selective retry (429 vs 400), 3-concurrency queue, thinking 400 fallback, and zero-leak usage logs', async () => {
  let activeInFlight = 0;
  let maxObservedConcurrent = 0;
  let transient429Attempts = 0;
  let nonRetry400Attempts = 0;
  let thinkingFallbackAttempts = 0;
  const maxTokensSeen: number[] = [];
  const thinkingConfigsSeen: Array<Record<string, unknown> | undefined> = [];

  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    initialConfig: { dailyRunLimit: 50, rateLimitPerMinute: 50 },
    geminiGenerator: async (params) => {
      activeInFlight += 1;
      if (activeInFlight > maxObservedConcurrent) {
        maxObservedConcurrent = activeInFlight;
      }
      maxTokensSeen.push(params.maxOutputTokens || 0);
      thinkingConfigsSeen.push(params.forceDisableThinking ? undefined : { tier: params.thinkingTier });

      try {
        if (params.contents.includes('DELAY_QUEUE_TEST')) {
          await new Promise((r) => setTimeout(r, 60));
        }
        if (params.contents.includes('TEST_TRUNCATED')) {
          return {
            text: '{"core": {"cover_text": "Đầu ra bị cắt giữa chừng do MAX_TOKENS',
            groundingSources: [],
            finishReason: 'MAX_TOKENS',
            promptTokens: 120,
            outputTokens: params.maxOutputTokens || 512
          };
        }
        if (params.contents.includes('TEST_429_RETRY')) {
          transient429Attempts += 1;
          if (transient429Attempts === 1) {
            throw new Error('429 RESOURCE_EXHAUSTED: Rate limit exceeded');
          }
        }
        if (params.contents.includes('TEST_400_NO_RETRY')) {
          nonRetry400Attempts += 1;
          throw new Error('400 INVALID_ARGUMENT: Bad request payload');
        }
        if (params.contents.includes('TEST_THINKING_400_FALLBACK')) {
          thinkingFallbackAttempts += 1;
          if (!params.forceDisableThinking) {
            throw new Error('400 INVALID_ARGUMENT: thinkingLevel is not supported for this model');
          }
        }
        const promptTok = Math.max(10, Math.ceil(params.contents.length / 4));
        return {
          text: validResearchJson,
          groundingSources: [],
          searchQueryCount: params.search ? 2 : 0,
          finishReason: 'STOP',
          promptTokens: promptTok,
          outputTokens: 220,
          thoughtsTokens: params.forceDisableThinking ? 0 : 90,
          cachedTokens: 0
        };
      } finally {
        activeInFlight -= 1;
      }
    }
  });

  try {
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid_allowed_token'
    };

    // O3: Rapid double-click on same (channelId, agentId, itemId) -> 1st succeeds, 2nd rejected with 409 CONCURRENT_RUN
    const [click1, click2] = await Promise.all([
      fetch(`${srv.baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          agentId: 'research',
          channelId: 'ch_lock_test',
          itemId: null,
          contextXml: '<task>DELAY_QUEUE_TEST SECRET_PROMPT_DO_NOT_LOG</task>'
        })
      }),
      fetch(`${srv.baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          agentId: 'research',
          channelId: 'ch_lock_test',
          itemId: null,
          contextXml: '<task>DELAY_QUEUE_TEST SECRET_PROMPT_DO_NOT_LOG</task>'
        })
      })
    ]);
    const statuses = [click1.status, click2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    // O4: Result reuse endpoint records resultStatus='reused' and consumes 0 daily runs
    const statusBeforeReuse = (await (
      await fetch(`${srv.baseUrl}/api/status`, { headers: authHeader })
    ).json()) as { userDailyRuns: number };
    const reuseRes = await fetch(`${srv.baseUrl}/api/agent/reuse`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ agentId: 'research', modelUsed: 'MODEL_FLASH', thinkingLevel: 'medium' })
    });
    assert.equal(reuseRes.status, 200);
    const reuseBody = (await reuseRes.json()) as { ok: boolean; resultStatus: string; userDailyRuns: number };
    assert.equal(reuseBody.resultStatus, 'reused');
    const statusAfterReuse = (await (
      await fetch(`${srv.baseUrl}/api/status`, { headers: authHeader })
    ).json()) as {
      userDailyRuns: number;
    };
    assert.equal(statusAfterReuse.userDailyRuns, statusBeforeReuse.userDailyRuns);

    // O5: Simulated MAX_TOKENS triggers 1 retry with 1.5x maxOutputTokens and lowered thinking, and returns OUTPUT_TRUNCATED ("Đầu ra bị cắt", not "JSON lỗi")
    maxTokensSeen.length = 0;
    const truncRes = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'packaging',
        channelId: 'ch_trunc',
        itemId: 'item_1',
        contextXml: '<task>TEST_TRUNCATED</task>'
      })
    });
    assert.equal(truncRes.status, 422);
    const truncBody = (await truncRes.json()) as { error: string; errorType: string; resultStatus: string };
    assert.equal(truncBody.errorType, 'OUTPUT_TRUNCATED');
    assert.equal(truncBody.resultStatus, 'truncated');
    assert.ok(truncBody.error.includes('Đầu ra bị cắt'));
    assert.ok(!truncBody.error.includes('JSON lỗi'));
    // Attempt 1 used base 8192 (packaging default for Gemini 4), Attempt 2 used 1.5x = 12288
    assert.equal(maxTokensSeen.length, 2);
    assert.equal(maxTokensSeen[0], 8192);
    assert.equal(maxTokensSeen[1], 12288);

    // O6: 429 retries 1 time (2 attempts total) and succeeds; 400 does NOT retry (1 attempt total)
    const res429 = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_429',
        contextXml: '<task>TEST_429_RETRY</task>'
      })
    });
    assert.equal(res429.status, 200);
    assert.equal(transient429Attempts, 2);

    const res400 = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_400',
        contextXml: '<task>TEST_400_NO_RETRY</task>'
      })
    });
    assert.equal(res400.status, 400);
    assert.equal(nonRetry400Attempts, 1);

    // O8: Unsupported thinking parameter 400 error strips thinkingConfig, retries once, and succeeds
    const resThinkingFallback = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_think_fallback',
        contextXml: '<task>TEST_THINKING_400_FALLBACK</task>',
        overrideConfig: { id: 'research', ownerId: 'u_allowed', modelKey: 'MODEL_PRO', updatedAt: '' }
      })
    });
    assert.equal(resThinkingFallback.status, 200);
    assert.equal(thinkingFallbackAttempts, 2);

    // O7: Firing 6 concurrent calls caps active concurrent execution at MAX_CONCURRENT_CALLS = 3 while all 6 complete with 200
    maxObservedConcurrent = 0;
    const sixCalls = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        fetch(`${srv.baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: authHeader,
          body: JSON.stringify({
            agentId: 'research',
            channelId: `ch_conc_${i}`,
            contextXml: `<task>DELAY_QUEUE_TEST batch ${i}</task>`
          })
        })
      )
    );
    assert.ok(sixCalls.every((r) => r.status === 200));
    assert.ok(maxObservedConcurrent <= 3, `Expected maxObservedConcurrent <= 3, got ${maxObservedConcurrent}`);

    // O10: Verify diagnosticLogs and usage/{yyyy-mm-dd} contain zero prompt text, zero output text, and zero keys
    const finalStatus = (await (
      await fetch(`${srv.baseUrl}/api/status`, { headers: authHeader })
    ).json()) as Record<string, unknown>;
    const serializedStatus = JSON.stringify(finalStatus);
    assert.ok(!serializedStatus.includes('SECRET_PROMPT_DO_NOT_LOG'));
    assert.ok(!serializedStatus.includes('Tóm tắt ngách kiểm thử'));
    assert.ok(!serializedStatus.includes('GEMINI_API_KEY'));
  } finally {
    await srv.close();
  }
});

test('B1 & B3 Sample Flow (16 runs: Research -> Strategy -> Planner -> 3 items x (Script -> Packaging -> Production -> QA) -> Analytics): Baseline vs Optimized comparison and O2 schema validation', async () => {
  const {
    buildAgentContextXml,
    createDefaultChannelProfile,
    parseAndValidateAgentJson
  } = await import('../utils/contextBuilder');
  const { getPresetPlatformProfiles } = await import('../config/defaultPlatforms');
  const { getEffectiveAgentConfig } = await import('../config/agents.config');
  const { setBaselineMeasurementMode } = await import('../config/optimization.config');

  const presets = getPresetPlatformProfiles('u_bench');
  const plat = {
    ...presets[0],
    hookGuidelines: 'Mở đầu 3 giây trực diện vào vấn đề hoặc con số cụ thể; tránh chào hỏi rườm rà.',
    ctaMechanisms: 'Kêu gọi bình luận từ khóa để nhận mẫu template hoặc lưu bài viết.',
    restrictions: 'Không gắn link ngoài trực tiếp trong phần mô tả chính; không dùng nhạc vi phạm bản quyền.',
    monetization: 'Affiliate sản phẩm số, khóa học ngắn hạn và dịch vụ tư vấn quy trình.'
  };

  const ch = {
    id: 'ch_sample_16',
    ownerId: 'u_bench',
    name: 'Kênh Hiệu Suất & Tự Động Hóa',
    platformId: plat.id,
    channelType: plat.channelTypes[0],
    status: 'active' as const,
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Tự động hóa quy trình làm việc văn phòng với Google Sheets & No-code',
      audience: 'Nhân viên văn phòng, quản lý cấp trung 24-38 tuổi muốn giảm việc thủ công lặp lại',
      goals90d: 'Đạt 25.000 người theo dõi thật và 300 lượt đăng ký nhận bộ template tự động hóa'
    },
    createdAt: '2026-11-05T00:00:00.000Z',
    updatedAt: '2026-11-05T00:00:00.000Z'
  };

  const mockOutputsByAgent: Record<string, any> = {
    research: {
      core: {
        niche_summary: 'Ngách tự động hóa văn phòng có nhu cầu rất cao từ nhóm nhân sự hành chính, kế toán, marketing.',
        audience_pain_points: [
          'Mất 2-3 giờ mỗi ngày copy-paste dữ liệu giữa các file báo cáo',
          'Sợ công thức phức tạp hoặc phải viết code khó hiểu',
          'Báo cáo dễ sai sót số liệu khi tổng hợp thủ công cuối tuần'
        ],
        content_angles: [
          { title: 'Trước vs Sau khi tự động hóa 1 thao tác tốn 2 giờ', why_it_works: 'Tạo tương phản thị giác rõ rệt trong 3 giây đầu', suggested_format_id: plat.formats[0].id },
          { title: '3 hàm Google Sheets thay thế 10 bước lọc tay', why_it_works: 'Dễ lưu lại để áp dụng ngay tại bàn làm việc', suggested_format_id: plat.formats[0].id },
          { title: 'Sai lầm khiến file báo cáo chung luôn bị lỗi công thức', why_it_works: 'Đánh trúng nỗi sợ phổ biến nơi công sở', suggested_format_id: plat.formats[0].id }
        ]
      },
      platform: {
        competitors: [
          { name: 'Excel Thực Chiến VN', url: 'https://example.com/c1', format: 'Video ngắn 60s', frequency: '5 bài/tuần', what_works: 'Quay màn hình rõ nét', gap: 'Thiếu quy trình tự động hóa liên ứng dụng' },
          { name: 'Văn Phòng Thông Minh', url: 'https://example.com/c2', format: 'Carousel + Reels', frequency: '4 bài/tuần', what_works: 'Template tặng kèm đẹp', gap: 'Ít giải thích nguyên lý để người xem tự sửa' }
        ],
        format_trends: ['Video quay màn hình chia đôi kèm mặt người nói 45-60 giây', 'Phụ đề nổi bật từ khóa công thức']
      },
      assumptions: ['Khán giả dùng Google Sheets và Excel song song tại công ty'],
      verify_next: ['Kiểm tra tỷ lệ lưu bài giữa định dạng 45s và 90s'],
      sources: [{ title: 'Meta Creators Guide', url: 'https://facebook.com/creators' }]
    },
    strategy: {
      core: {
        audience_persona: 'Minh (28 tuổi, Chuyên viên vận hành), quản lý 5 bảng theo dõi tiến độ mỗi ngày, muốn tan làm đúng giờ',
        positioning: 'Người đồng hành giúp dân văn phòng giải phóng 5 giờ làm báo cáo thủ công mỗi tuần bằng công cụ sẵn có',
        name_options: ['Văn Phòng Tự Động', 'Sheets Thực Chiến', '5 Phút Tự Động Hóa', 'Tan Làm Đúng Giờ', 'Quy Trình Tinh Gọn'],
        slogan: 'Biến 2 giờ báo cáo thủ công thành 15 giây tự động',
        tone_guide: 'Thực tế, rõ ràng từng bước, tôn trọng thời gian người xem, không dùng thuật ngữ lập trình phức tạp',
        pillars: [
          { name: 'Tự động hóa Bảng tính', ratio: 45, description: 'Biến thao tác lọc/gộp thủ công thành tự động bằng hàm có sẵn' },
          { name: 'Quy trình Không Code', ratio: 35, description: 'Kết nối biểu mẫu, bảng tính và thông báo email tự động' },
          { name: 'Tư duy Thiết kế Dữ liệu', ratio: 20, description: 'Cấu trúc bảng chuẩn ngay từ đầu để không bao giờ phải làm lại' }
        ]
      },
      platform: {
        profile_setup: {
          display_name: 'Minh | Tự Động Hóa Văn Phòng',
          bio: 'Giúp bạn tiết kiệm 5 giờ làm báo cáo mỗi tuần với Google Sheets & No-code.',
          avatar_cover_notes: 'Ảnh chân dung sáng rõ kèm dòng chữ Gộp Báo Cáo Trong 15 Giây'
        },
        format_mix: [{ format_id: plat.formats[0].id, ratio: 70 }, { format_id: plat.formats[1]?.id || plat.formats[0].id, ratio: 30 }],
        roadmap: {
          d30: { goal: 'Chuẩn hóa định dạng video 60s và kiểm chứng 3 trụ cột', kpis: [{ metric_id: 'views', target: '15 bài đăng, giữ chân 3s > 60%' }] },
          d60: { goal: 'Nhân bản góc tiếp cận có tỷ lệ lưu cao nhất', kpis: [{ metric_id: 'saves', target: '500 lượt lưu/tuần' }] },
          d90: { goal: 'Chuyển đổi người xem thành danh sách nhận template định kỳ', kpis: [{ metric_id: 'leads', target: '300 lượt đăng ký' }] }
        }
      },
      assumptions: ['Tần suất 4 bài/tuần phù hợp với quỹ thời gian sản xuất cá nhân'],
      verify_next: ['Đo khung giờ 12:00 trưa so với 19:30 tối'],
      sources: []
    },
    planner: {
      core: {
        ideas: [
          { id: 'idea_1', pillar: 'Tự động hóa Bảng tính', idea: 'Gộp báo cáo 12 tháng chỉ bằng 1 công thức duy nhất', goal: 'tiếp cận' },
          { id: 'idea_2', pillar: 'Quy trình Không Code', idea: 'Tự động gửi email nhắc hạn hợp đồng từ Google Sheets', goal: 'giữ chân' },
          { id: 'idea_3', pillar: 'Tư duy Thiết kế Dữ liệu', idea: '3 lỗi trình bày bảng khiến bạn không thể dùng Pivot Table', goal: 'chuyển đổi' }
        ]
      },
      platform: {
        calendar: [
          { day: 1, idea_id: 'idea_1', topic: 'Gộp báo cáo 12 tháng chỉ bằng 1 công thức duy nhất', format_id: plat.formats[0].id },
          { day: 2, idea_id: 'idea_2', topic: 'Tự động gửi email nhắc hạn hợp đồng từ Google Sheets', format_id: plat.formats[0].id },
          { day: 3, idea_id: 'idea_3', topic: '3 lỗi trình bày bảng khiến bạn không thể dùng Pivot Table', format_id: plat.formats[0].id }
        ]
      },
      assumptions: ['3 mục đầu tiên đại diện cho 3 trụ cột cốt lõi'],
      verify_next: ['Theo dõi tỷ lệ hoàn thành video của mục ngày 1'],
      sources: []
    },
    script: {
      core: {
        key_message: 'Đừng copy-paste từng sheet tháng nữa, hãy dùng mảng động kèm QUERY để tự động cập nhật.',
        story_beats: ['Nỗi đau copy-paste cuối tháng', 'Cấu trúc hàm QUERY gộp 12 sheet', 'Kết quả tự động cập nhật khi thêm dòng mới'],
        evidence: ['Thử nghiệm thực tế trên bảng 5.000 dòng giảm thời gian tổng hợp từ 45 phút xuống 15 giây']
      },
      platform: {
        hooks: [
          'Dừng ngay việc copy-paste 12 sheet báo cáo mỗi cuối tháng!',
          'Cách tôi gộp 12 bảng dữ liệu chỉ trong 15 giây mà không sợ lệch cột',
          'Công thức duy nhất giúp bảng tổng hợp năm tự cập nhật suốt 365 ngày'
        ],
        script: {
          hook: 'Mỗi cuối tháng bạn vẫn mở 12 sheet ra copy-paste vào bảng tổng hợp?',
          problem: 'Chỉ cần 1 người chèn thêm cột là toàn bộ báo cáo tổng hợp bị lệch số liệu.',
          main: 'Dùng ngay cú pháp mảng {Thang1!A2:F; Thang2!A2:F} kết hợp hàm QUERY.',
          climax: 'Ngay khi nhập thêm dòng ở Tháng 3, bảng tổng hợp tự động cập nhật tức thì.',
          cta: 'Bình luận từ khóa GOPBANG để nhận file mẫu đã gắn sẵn công thức.'
        },
        on_screen_captions: ['0-3s: Ngừng copy-paste 12 sheet!', '3-25s: Công thức QUERY({Thang1;Thang2})', '25-50s: Tự động thêm dòng mới'],
        format_id: plat.formats[0].id
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    packaging: {
      core: {},
      platform: {
        caption_options: [
          'Cách gộp 12 sheet báo cáo tự động trong 15 giây mà không cần copy-paste.',
          'Mẹo Google Sheets giúp dân văn phòng về sớm cuối tháng.',
          'Tạm biệt lỗi lệch cột khi tổng hợp báo cáo năm với hàm QUERY.',
          'Chỉ 1 công thức duy nhất để nối dữ liệu từ 12 tháng.',
          'Lưu ngay công thức này trước kỳ báo cáo cuối tháng!'
        ],
        cover_text: 'GỘP 12 SHEET TRONG 15 GIÂY',
        hashtags_or_keywords: ['googlesheets', 'kynangvanphong', 'tudonghoa', 'hieusuat'],
        pinned_or_first_comment: 'Bình luận GOPBANG để mình gửi link bản sao Google Sheets mẫu nhé!',
        discussion_question: 'Hiện tại mỗi cuối tháng bạn tốn bao lâu để gộp báo cáo từ các phòng ban?',
        rationale: 'Chữ bìa ngắn 6 từ dễ đọc trên điện thoại, câu hỏi mở kích thích bình luận thật.'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    production: {
      core: {},
      platform: {
        shot_list: [
          { time: '00:00 - 00:04', visual: 'Cảnh 12 tab sheet dưới đáy màn hình và thao tác copy bị lỗi #REF!', audio: 'Câu hook mở đầu nhanh, dứt khoát' },
          { time: '00:04 - 00:35', visual: 'Zoom cận cảnh ô A1 gõ công thức QUERY và nhấn Enter', audio: 'Giải thích ngắn gọn 2 tham số chính' },
          { time: '00:35 - 00:50', visual: 'Thêm 1 dòng mới ở Tháng 3 và chuyển sang bảng Tổng hợp thấy hiện ngay', audio: 'Chứng minh tính tự động và đọc CTA' }
        ],
        on_screen_text: ['Đặt phụ đề ở vùng an toàn trung tâm, cách đáy màn hình tối thiểu 25%'],
        aspect_ratio_and_length: '9:16 dọc (1080x1920), thời lượng 48 giây',
        music_notes: 'Nhịp lo-fi hiện đại 105 BPM từ thư viện âm thanh hợp lệ của nền tảng, âm lượng -22dB',
        tools: ['OBS Studio quay màn hình', 'CapCut biên tập phụ đề'],
        checklist: ['Phóng to bảng tính 175% trước khi quay', 'Kiểm tra âm lượng giọng đọc đạt -14 LUFS'],
        batch_plan: 'Chuẩn bị sẵn 3 file dữ liệu mẫu và quay liên tiếp 3 bài trong 45 phút tối thứ Bảy'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    qa: {
      core: {},
      platform: {
        scores: { positioning: 9, appeal: 9, honesty: 9, originality: 8, policy: 9 },
        total: 8.8,
        pass: true,
        issues: [],
        required_fixes: [],
        agent_to_redo: 'script'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    analytics: {
      core: {
        winning_patterns: [
          { pattern: 'Quay cận cảnh ô công thức zoom 200% ngay 3 giây đầu', evidence: 'Tỷ lệ giữ chân đạt 68%, lượt lưu 1.420' }
        ]
      },
      platform: {
        diagnosis: 'Nhóm bài hướng dẫn công thức ngắn dưới 50 giây có tỷ lệ lưu cao gấp đôi trung bình kênh.',
        bottleneck: 'Tỷ lệ chuyển đổi từ người xem sang bình luận nhận file ở bài lý thuyết còn thấp.',
        metric_findings: [
          { metric_id: plat.keyMetrics[0]?.id || 'views', note: 'Tăng trưởng 102% so với tuần trước nhờ khung giờ 19:30' }
        ],
        top3_changes: [
          { change: 'Đưa kết quả bảng tổng hợp lên giây thứ 2', hypothesis: 'Tăng giữ chân 3 giây đầu lên 72%', how_to_test: 'Áp dụng cho 3 bài tuần tới' }
        ],
        scale_readiness: {
          ready: true,
          reasons: ['Đã có quy trình sản xuất ổn định', 'Tỷ lệ giữ chân vượt mục tiêu'],
          missing: ['Cần thêm 2 tuần duy trì tần suất đều đặn']
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  function runSixteenStepSimulation(isBaseline: boolean) {
    setBaselineMeasurementMode(isBaseline);
    const outputs: AgentOutput[] = [];
    const fiveWins: WinningItem[] = Array.from({ length: 5 }, (_, i) => ({
      id: `win_${i + 1}`,
      ownerId: 'u_bench',
      channelId: ch.id,
      sourceItemId: null,
      hook: `Hook mẫu thực chiến số ${i + 1} giúp giữ chân khán giả ngay 3 giây đầu`,
      summary: `Tóm tắt cấu trúc kịch bản mẫu thắng số ${i + 1} gồm 3 bước rõ ràng`,
      whyItWorked: `Đánh trúng nỗi đau làm báo cáo thủ công lặp đi lặp lại mỗi tuần (${i + 1})`,
      metricsNote: `Retention 7${i}%, 450 lượt lưu`,
      createdAt: `2026-11-0${i + 1}T00:00:00.000Z`
    }));
    const metricEntries: MetricEntry[] = [
      {
        id: 'met_curr',
        ownerId: 'u_bench',
        channelId: ch.id,
        date: '2026-11-05',
        period: 'Tuần 2',
        values: { views: 85000, retention: '68%', saves: 1420 },
        notes: 'Bài gộp 12 sheet đạt hiệu quả cao nhất tuần',
        createdAt: '2026-11-05T00:00:00.000Z'
      },
      {
        id: 'met_prev',
        ownerId: 'u_bench',
        channelId: ch.id,
        date: '2026-10-29',
        period: 'Tuần 1',
        values: { views: 42000, retention: '59%', saves: 610 },
        notes: 'Tuần đầu tiên thử nghiệm định dạng mới',
        createdAt: '2026-10-29T00:00:00.000Z'
      }
    ];

    const perAgentStats: Record<
      string,
      { runs: number; promptChars: number; estPromptTokens: number; searchCalls: number }
    > = {};

    const recordStep = (agentId: AgentId, itemId: string | null, calItem?: CalendarItem) => {
      const approvedOutputs = outputs.filter((o) => o.status === 'approved');
      const built = buildAgentContextXml({
        agentId,
        channel: ch,
        platformProfile: plat,
        approvedOutputs,
        itemId,
        calendarItem: calItem,
        winningItems: fiveWins,
        metricEntries,
        notes: ' Yêu cầu bám sát tệp khán giả văn phòng '
      });

      const eff = getEffectiveAgentConfig(agentId);
      // Baseline had qa.search = true before optimization Mục 5; Optimized has qa.search = false
      const usedSearch = isBaseline ? (agentId === 'research' || agentId === 'qa' || agentId === 'adapter') : eff.search;
      const rawJson = JSON.stringify(mockOutputsByAgent[agentId]);
      const validated = parseAndValidateAgentJson(rawJson, agentId);
      assert.equal(validated.valid, true, `O2 schema check failed for ${agentId}`);

      const out: AgentOutput = {
        id: `out_${agentId}_${itemId || 'ch'}_${outputs.length + 1}`,
        ownerId: 'u_bench',
        channelId: ch.id,
        agentId,
        itemId,
        version: 1,
        status: 'approved',
        inherited: false,
        notes: 'Yêu cầu bám sát tệp khán giả văn phòng',
        contextSent: built.contextXml,
        result: validated.valid ? validated.data : mockOutputsByAgent[agentId],
        createdAt: new Date().toISOString(),
        approvedAt: new Date().toISOString()
      };
      outputs.push(out);

      if (!perAgentStats[agentId]) {
        perAgentStats[agentId] = { runs: 0, promptChars: 0, estPromptTokens: 0, searchCalls: 0 };
      }
      perAgentStats[agentId].runs += 1;
      perAgentStats[agentId].promptChars += built.charCount;
      perAgentStats[agentId].estPromptTokens += Math.ceil(built.charCount / 4);
      perAgentStats[agentId].searchCalls += usedSearch ? 1 : 0;
    };

    // 1. Research -> 2. Strategy -> 3. Planner
    recordStep('research', null);
    recordStep('strategy', null);
    recordStep('planner', null);

    // 3 Calendar items x (Script -> Packaging -> Production -> QA) = 12 runs
    for (let d = 1; d <= 3; d++) {
      const calItem: CalendarItem = {
        id: `item_sample_${d}`,
        ownerId: 'u_bench',
        channelId: ch.id,
        day: d,
        topic: `Chủ đề mẫu ngày ${d}: Tự động hóa báo cáo`,
        formatId: plat.formats[0].id,
        goal: 'tiếp cận',
        pillar: 'Tự động hóa Bảng tính',
        origin: 'planner',
        status: 'in_progress',
        publishedAt: null,
        publishedUrl: null,
        createdAt: '2026-11-05T00:00:00.000Z',
        updatedAt: '2026-11-05T00:00:00.000Z'
      };
      recordStep('script', calItem.id, calItem);
      recordStep('packaging', calItem.id, calItem);
      recordStep('production', calItem.id, calItem);
      recordStep('qa', calItem.id, calItem);
    }

    // 16. Analytics
    recordStep('analytics', null);

    assert.equal(outputs.length, 16);
    return perAgentStats;
  }

  const baselineStats = runSixteenStepSimulation(true);
  const optimizedStats = runSixteenStepSimulation(false);

  // Verify every single agent in the 16-step flow has fewer input chars/tokens in Optimized mode than Baseline mode!
  const summaryRows = ['research', 'strategy', 'planner', 'script', 'packaging', 'production', 'qa', 'analytics'].map((agentId) => {
    const base = baselineStats[agentId];
    const opt = optimizedStats[agentId];
    assert.equal(base.runs, opt.runs);
    assert.ok(
      opt.promptChars < base.promptChars,
      `Expected optimized promptChars (${opt.promptChars}) < baseline (${base.promptChars}) for ${agentId}`
    );
    return {
      agentId,
      runs: base.runs,
      baseAvgChars: Math.round(base.promptChars / base.runs),
      optAvgChars: Math.round(opt.promptChars / opt.runs),
      baseAvgPromptTok: Math.round(base.estPromptTokens / base.runs),
      optAvgPromptTok: Math.round(opt.estPromptTokens / opt.runs),
      baseSearchCalls: base.searchCalls,
      optSearchCalls: opt.searchCalls
    };
  });
  console.log('SAMPLE_16_STEP_BENCHMARK_JSON=' + JSON.stringify(summaryRows));

  // Verify QA search calls dropped from 3 in baseline to 0 in default optimized mode (O9)
  assert.equal(baselineStats.qa.searchCalls, 3);
  assert.equal(optimizedStats.qa.searchCalls, 0);
});

test('Strict env model enforcement: honors env MODEL_PRO/MODEL_FLASH verbatim and fails immediately without fallback on 404, 503, and /api/gemini/ping', async () => {
  const {
    getConfiguredFlashModel,
    getConfiguredProModel,
    getFallbackModels,
    resolveModelName
  } = await import('../config/models.config');
  const { getDisplayModelLabel, resolveLiveModelName } = await import('../config/agents.config');

  const prevPro = process.env.MODEL_PRO;
  const prevFlash = process.env.MODEL_FLASH;

  try {
    // 1. Env model is read verbatim (including gemini-4-argon and custom names) with zero fallback models
    process.env.MODEL_PRO = 'gemini-4-argon';
    process.env.MODEL_FLASH = 'gemini-custom-broken-flash';
    assert.equal(getConfiguredProModel(), 'gemini-4-argon');
    assert.equal(getConfiguredFlashModel(), 'gemini-custom-broken-flash');
    assert.equal(resolveModelName('MODEL_PRO'), 'gemini-4-argon');
    assert.equal(resolveModelName('MODEL_FLASH'), 'gemini-custom-broken-flash');
    assert.deepEqual(getFallbackModels('gemini-4-argon'), []);
    assert.deepEqual(getFallbackModels('gemini-custom-broken-flash'), []);
    assert.equal(
      resolveLiveModelName('MODEL_PRO', { modelPro: 'gemini-4-hydrogen', modelFlash: 'gemini-4-neon' }),
      'gemini-4-hydrogen'
    );
    assert.equal(
      getDisplayModelLabel('MODEL_PRO', { modelPro: 'gemini-4-hydrogen', modelFlash: 'gemini-4-neon' }),
      'MODEL_PRO (gemini-4-hydrogen)'
    );
    assert.equal(
      getDisplayModelLabel('MODEL_FLASH', { modelPro: 'gemini-4-hydrogen', modelFlash: 'gemini-4-neon' }),
      'MODEL_FLASH (gemini-4-neon)'
    );

    const modelsCalledOn404: string[] = [];
    const modelsCalledOn503: string[] = [];
    const modelsCalledOnPing: string[] = [];

    const srv = await startTestServer({
      tokenVerifier: mockTokenVerifier,
      initialConfig: { dailyRunLimit: 50, rateLimitPerMinute: 50, maxRetryDelayMs: 10 },
      geminiGenerator: async (params) => {
        if (params.mode === 'ping') {
          modelsCalledOnPing.push(params.model);
          const err = new Error(`404 NOT_FOUND: models/${params.model} is not found for API version v1beta`) as Error & {
            status?: number;
          };
          err.status = 404;
          throw err;
        }
        if (params.contents.includes('TEST_STRICT_404')) {
          modelsCalledOn404.push(params.model);
          const err = new Error(`404 NOT_FOUND: models/${params.model} is not found for API version v1beta`) as Error & {
            status?: number;
          };
          err.status = 404;
          throw err;
        }
        if (params.contents.includes('TEST_STRICT_503')) {
          modelsCalledOn503.push(params.model);
          const err = new Error('503 UNAVAILABLE: high demand') as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        return {
          text: validResearchJson,
          groundingSources: [],
          finishReason: 'STOP'
        };
      }
    });

    try {
      const authHeader = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_allowed_token'
      };

      // A. /api/agent/run with unavailable MODEL_PRO (404): fails on attempt 1 with 404, zero fallback calls
      const res404 = await fetch(`${srv.baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          agentId: 'strategy',
          channelId: 'ch_strict_404',
          contextXml: '<task>TEST_STRICT_404</task>'
        })
      });
      assert.equal(res404.status, 404);
      const body404 = (await res404.json()) as {
        error: string;
        errorType: string;
        modelUsed: string;
        attempts: number;
        retryable: boolean;
      };
      assert.equal(body404.errorType, 'MODEL_NOT_FOUND');
      assert.equal(body404.modelUsed, 'gemini-4-argon');
      assert.equal(body404.attempts, 1);
      assert.equal(body404.retryable, false);
      assert.ok(body404.error.includes('gemini-4-argon'));
      assert.deepEqual(modelsCalledOn404, ['gemini-4-argon']);

      // B. /api/agent/run with 503 overload: retries ONLY the exact configured model, never switches model
      const res503 = await fetch(`${srv.baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          agentId: 'strategy',
          channelId: 'ch_strict_503',
          contextXml: '<task>TEST_STRICT_503</task>'
        })
      });
      assert.equal(res503.status, 503);
      const body503 = (await res503.json()) as {
        error: string;
        errorType: string;
        modelUsed: string;
      };
      assert.equal(body503.errorType, 'MODEL_OVERLOADED');
      assert.equal(body503.modelUsed, 'gemini-4-argon');
      assert.ok(modelsCalledOn503.length >= 1);
      assert.deepEqual(Array.from(new Set(modelsCalledOn503)), ['gemini-4-argon']);
      assert.ok(!body503.error.includes('chuyển sang các model dự phòng'));

      // C. /api/gemini/ping with unavailable MODEL_FLASH: fails immediately on attempt 1 with 404, zero fallback calls
      const pingRes = await fetch(`${srv.baseUrl}/api/gemini/ping`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ modelType: 'flash' })
      });
      assert.equal(pingRes.status, 404);
      const pingBody = (await pingRes.json()) as {
        ok: boolean;
        model: string;
        errorType: string;
        error: string;
      };
      assert.equal(pingBody.ok, false);
      assert.equal(pingBody.model, 'gemini-custom-broken-flash');
      assert.equal(pingBody.errorType, 'MODEL_NOT_FOUND');
      assert.ok(pingBody.error.includes('gemini-custom-broken-flash'));
      assert.deepEqual(modelsCalledOnPing, ['gemini-custom-broken-flash']);
    } finally {
      await srv.close();
    }
  } finally {
    if (prevPro === undefined) delete process.env.MODEL_PRO;
    else process.env.MODEL_PRO = prevPro;
    if (prevFlash === undefined) delete process.env.MODEL_FLASH;
    else process.env.MODEL_FLASH = prevFlash;
  }
});

test('Live model discovery (/api/gemini/models), runtime apply-tiers, and 3-tier /api/gemini/ping work without fallback', async () => {
  const { clearRuntimeModelTierOverrides } = await import('../config/models.config');
  const prevPro = process.env.MODEL_PRO;
  const prevFlash = process.env.MODEL_FLASH;
  const prevLite = process.env.MODEL_LITE;

  let listCalls = 0;
  const pingedModels: string[] = [];

  try {
    clearRuntimeModelTierOverrides();
    process.env.MODEL_PRO = 'gemini-4-argon';
    process.env.MODEL_FLASH = 'gemini-4-hydrogen';
    process.env.MODEL_LITE = 'gemini-3.1-flash-lite';

    const srv = await startTestServer({
      tokenVerifier: mockTokenVerifier,
      modelLister: async () => {
        listCalls += 1;
        return [
          {
            name: 'models/gemini-4-neon',
            displayName: 'Gemini 4 Neon',
            inputTokenLimit: 1_048_576,
            outputTokenLimit: 65_536,
            supportedActions: ['generateContent']
          },
          {
            name: 'models/gemini-4-hydrogen',
            displayName: 'Gemini 4 Hydrogen',
            inputTokenLimit: 1_048_576,
            outputTokenLimit: 65_536,
            supportedActions: ['generateContent']
          },
          {
            name: 'models/gemini-3.1-flash-lite',
            displayName: 'Gemini 3.1 Flash Lite',
            inputTokenLimit: 1_048_576,
            outputTokenLimit: 65_536,
            supportedActions: ['generateContent']
          },
          {
            name: 'models/gemini-3.8-flash-tts',
            displayName: 'Gemini 3.8 Flash TTS',
            supportedActions: ['generateContent']
          },
          {
            name: 'models/lyria-3-pro-preview',
            displayName: 'Lyria 3 Pro Preview',
            supportedActions: ['generateContent']
          }
        ];
      },
      geminiGenerator: async (params) => {
        if (params.mode === 'ping') {
          pingedModels.push(params.model);
          if (params.model === 'gemini-4-argon') {
            const err = new Error('404 NOT_FOUND: models/gemini-4-argon is not found') as Error & {
              status?: number;
            };
            err.status = 404;
            throw err;
          }
          return { text: '{"ok": true}', groundingSources: [], finishReason: 'STOP' };
        }
        return { text: validResearchJson, groundingSources: [], finishReason: 'STOP' };
      }
    });

    try {
      const authHeader = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_allowed_token'
      };

      // 1. GET /api/gemini/models fetches & classifies + recommends all 6 tiers
      const res1 = await fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader });
      assert.equal(res1.status, 200);
      const body1 = (await res1.json()) as {
        ok: boolean;
        fromCache: boolean;
        ttsCount: number;
        musicCount: number;
        recommendations: {
          MODEL_PRO: { recommendedModel: string; currentAvailableOnKey: boolean };
          MODEL_FLASH: { recommendedModel: string; currentAvailableOnKey: boolean };
          MODEL_LITE: { recommendedModel: string; currentAvailableOnKey: boolean };
          MODEL_TTS: { recommendedModel: string; currentAvailableOnKey: boolean };
          MODEL_MUSIC: { recommendedModel: string; currentAvailableOnKey: boolean };
        };
      };
      assert.equal(body1.ok, true);
      assert.equal(body1.fromCache, false);
      assert.equal(body1.ttsCount, 1);
      assert.equal(body1.musicCount, 1);
      assert.equal(listCalls, 1);
      assert.equal(body1.recommendations.MODEL_PRO.currentAvailableOnKey, false);
      assert.equal(body1.recommendations.MODEL_PRO.recommendedModel, 'gemini-4-neon');
      assert.equal(body1.recommendations.MODEL_FLASH.recommendedModel, 'gemini-4-hydrogen');
      assert.equal(body1.recommendations.MODEL_LITE.recommendedModel, 'gemini-3.1-flash-lite');
      assert.equal(body1.recommendations.MODEL_TTS.recommendedModel, 'gemini-3.8-flash-tts');
      assert.equal(body1.recommendations.MODEL_MUSIC.recommendedModel, 'lyria-3-pro-preview');

      // 2. Second call hits 60s cache; ?refresh=1 bypasses cache
      const res2 = await fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader });
      const body2 = (await res2.json()) as { fromCache: boolean };
      assert.equal(body2.fromCache, true);
      assert.equal(listCalls, 1);

      const res3 = await fetch(`${srv.baseUrl}/api/gemini/models?refresh=1`, { headers: authHeader });
      const body3 = (await res3.json()) as { fromCache: boolean };
      assert.equal(body3.fromCache, false);
      assert.equal(listCalls, 2);

      // 3. Ping all 3 tiers before override -> 207 partial failure (PRO 404, FLASH & LITE ok, zero fallback)
      const pingBefore = await fetch(`${srv.baseUrl}/api/gemini/ping`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ modelType: 'all' })
      });
      assert.equal(pingBefore.status, 207);
      const pingBeforeBody = (await pingBefore.json()) as {
        ok: boolean;
        results: Record<'MODEL_PRO' | 'MODEL_FLASH' | 'MODEL_LITE', { ok: boolean; model: string }>;
      };
      assert.equal(pingBeforeBody.ok, false);
      assert.equal(pingBeforeBody.results.MODEL_PRO.ok, false);
      assert.equal(pingBeforeBody.results.MODEL_PRO.model, 'gemini-4-argon');
      assert.equal(pingBeforeBody.results.MODEL_FLASH.ok, true);
      assert.equal(pingBeforeBody.results.MODEL_LITE.ok, true);

      // 4. POST /api/gemini/models/apply-tiers rejects malformed model names
      const badApply = await fetch(`${srv.baseUrl}/api/gemini/models/apply-tiers`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ modelPro: 'invalid model with spaces!' })
      });
      assert.equal(badApply.status, 400);

      // 5. Apply recommended PRO, IMAGE, TTS & MUSIC tiers for session -> /api/status & ping all now succeed (200)
      const applyRes = await fetch(`${srv.baseUrl}/api/gemini/models/apply-tiers`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          modelPro: 'gemini-4-neon',
          modelImage: 'gemini-3-pro-image',
          modelTts: 'gemini-3.8-flash-tts',
          modelMusic: 'lyria-3-pro-preview'
        })
      });
      assert.equal(applyRes.status, 200);
      const applyBody = (await applyRes.json()) as {
        ok: boolean;
        modelPro: string;
        modelImage: string;
        modelTts: string;
        modelMusic: string;
        runtimeModelOverridesActive: boolean;
      };
      assert.equal(applyBody.ok, true);
      assert.equal(applyBody.modelPro, 'gemini-4-neon');
      assert.equal(applyBody.modelImage, 'gemini-3-pro-image');
      assert.equal(applyBody.modelTts, 'gemini-3.8-flash-tts');
      assert.equal(applyBody.modelMusic, 'lyria-3-pro-preview');
      assert.equal(applyBody.runtimeModelOverridesActive, true);

      const statusRes = await fetch(`${srv.baseUrl}/api/status`, { headers: authHeader });
      const statusBody = (await statusRes.json()) as {
        modelPro: string;
        modelFlash: string;
        modelLite: string;
        modelImage: string;
        modelTts: string;
        modelMusic: string;
        runtimeModelOverridesActive: boolean;
        envModels: { modelPro: string; modelImage: string; modelTts: string; modelMusic: string };
      };
      assert.equal(statusBody.modelPro, 'gemini-4-neon');
      assert.equal(statusBody.modelLite, 'gemini-3.1-flash-lite');
      assert.equal(statusBody.modelImage, 'gemini-3-pro-image');
      assert.equal(statusBody.modelTts, 'gemini-3.8-flash-tts');
      assert.equal(statusBody.modelMusic, 'lyria-3-pro-preview');
      assert.equal(statusBody.runtimeModelOverridesActive, true);
      assert.equal(statusBody.envModels.modelPro, 'gemini-4-argon');

      const pingAfter = await fetch(`${srv.baseUrl}/api/gemini/ping`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ modelType: 'all' })
      });
      assert.equal(pingAfter.status, 200);
      const pingAfterBody = (await pingAfter.json()) as { ok: boolean };
      assert.equal(pingAfterBody.ok, true);

      // 6. Reset back to .env restores original MODEL_PRO, MODEL_IMAGE, MODEL_TTS & MODEL_MUSIC
      const resetRes = await fetch(`${srv.baseUrl}/api/gemini/models/apply-tiers`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ reset: true })
      });
      assert.equal(resetRes.status, 200);
      const resetBody = (await resetRes.json()) as {
        modelPro: string;
        modelImage: string;
        modelTts: string;
        modelMusic: string;
        runtimeModelOverridesActive: boolean;
      };
      assert.equal(resetBody.modelPro, 'gemini-4-argon');
      assert.equal(resetBody.modelImage, 'gemini-nano-banana-2.1');
      assert.equal(resetBody.modelTts, 'gemini-3.8-flash-lite-tts');
      assert.equal(resetBody.modelMusic, 'lyria-3-clip-preview');
      assert.equal(resetBody.runtimeModelOverridesActive, false);
    } finally {
      await srv.close();
    }
  } finally {
    clearRuntimeModelTierOverrides();
    if (prevPro === undefined) delete process.env.MODEL_PRO;
    else process.env.MODEL_PRO = prevPro;
    if (prevFlash === undefined) delete process.env.MODEL_FLASH;
    else process.env.MODEL_FLASH = prevFlash;
    if (prevLite === undefined) delete process.env.MODEL_LITE;
    else process.env.MODEL_LITE = prevLite;
  }
});

test('HTTP 429 Quota errors surface exact Google quota metric, limit, retryDelay, and fail fast on hard daily/zero limits', async () => {
  let rpmAttempts = 0;
  let dailyAttempts = 0;
  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    initialConfig: { dailyRunLimit: 50, rateLimitPerMinute: 50, maxRetryDelayMs: 10 },
    geminiGenerator: async (params) => {
      if (params.contents.includes('TEST_429_RPM_DETAIL')) {
        rpmAttempts += 1;
        const err = new Error(
          JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message:
                'You exceeded your current quota.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-4-hydrogen\nPlease retry in 37.4s.',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [
                    {
                      quotaMetric:
                        'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                      quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
                      quotaValue: '5'
                    }
                  ]
                },
                {
                  '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                  retryDelay: '37s'
                }
              ]
            }
          })
        ) as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      if (params.contents.includes('TEST_429_DAILY_FAILFAST')) {
        dailyAttempts += 1;
        const err = new Error(
          JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Daily quota exhausted.',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [
                    {
                      quotaMetric:
                        'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                      quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                      quotaValue: '20'
                    }
                  ]
                }
              ]
            }
          })
        ) as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      return { text: validResearchJson, groundingSources: [], finishReason: 'STOP' };
    }
  });

  try {
    const authHeader = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid_allowed_token'
    };

    const resRpm = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_429_rpm',
        contextXml: '<task>TEST_429_RPM_DETAIL</task>'
      })
    });
    assert.equal(resRpm.status, 429);
    const bodyRpm = (await resRpm.json()) as {
      error: string;
      errorType: string;
      quotaDetails?: { retryAfterSeconds: number; violations: Array<{ quotaValue?: string }> };
    };
    assert.equal(bodyRpm.errorType, 'QUOTA_EXCEEDED');
    assert.equal(rpmAttempts, 2); // transient RPM retried once
    assert.ok(bodyRpm.error.includes('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'));
    assert.ok(bodyRpm.error.includes('giới hạn: 5'));
    assert.ok(bodyRpm.error.includes('38 giây'));
    assert.ok(bodyRpm.error.includes('Chi tiết gốc từ Google:'));
    assert.equal(bodyRpm.quotaDetails?.retryAfterSeconds, 38);

    const resDaily = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_429_daily',
        contextXml: '<task>TEST_429_DAILY_FAILFAST</task>'
      })
    });
    assert.equal(resDaily.status, 429);
    assert.equal(dailyAttempts, 1); // hard daily limit fails fast without futile retry
    const bodyDaily = (await resDaily.json()) as { error: string; quotaDetails?: { isDailyLimit: boolean } };
    assert.equal(bodyDaily.quotaDetails?.isDailyLimit, true);
    assert.ok(bodyDaily.error.includes('RPD'));
    assert.ok(bodyDaily.error.includes('giới hạn: 20'));
  } finally {
    await srv.close();
  }
});

test('Reload recovery (/api/agent/runs & /api/agent/runs/ack): survives HTTP disconnect, returns activeRun on 409, isolates users, recovers completed output, and honors explicit cancel', async () => {
  let resolveSlowRun!: () => void;
  let slowRunStartedResolve!: () => void;
  const slowRunStarted = new Promise<void>((r) => {
    slowRunStartedResolve = r;
  });

  let releaseCancelRun!: () => void;
  let cancelRunStartedResolve!: () => void;
  const cancelRunStarted = new Promise<void>((r) => {
    cancelRunStartedResolve = r;
  });

  const multiUserVerifier = async (token: string) => {
    if (token === 'token_user_a') {
      return { uid: 'uid_a', email: 'usera@example.com', emailVerified: true };
    }
    if (token === 'token_user_b') {
      return { uid: 'uid_b', email: 'userb@example.com', emailVerified: true };
    }
    throw new Error('Invalid JWT');
  };

  const srv = await startTestServer({
    tokenVerifier: multiUserVerifier,
    initialConfig: {
      dailyRunLimit: 50,
      rateLimitPerMinute: 50,
      allowedEmails: ['usera@example.com', 'userb@example.com']
    },
    geminiGenerator: async (params) => {
      if (params.contents.includes('RELOAD_DETACHED_RUN')) {
        slowRunStartedResolve();
        await new Promise<void>((resolve) => {
          resolveSlowRun = resolve;
        });
      } else if (params.contents.includes('CANCEL_DETACHED_RUN')) {
        cancelRunStartedResolve();
        await new Promise<void>((resolve, reject) => {
          releaseCancelRun = resolve;
          if (params.signal) {
            params.signal.addEventListener('abort', () => {
              const err = new Error('ABORTED') as Error & { code?: string };
              err.code = 'ABORTED';
              reject(err);
            });
          }
        });
      }
      return { text: validResearchJson, groundingSources: [], finishReason: 'STOP' };
    }
  });

  try {
    const headersA = { 'Content-Type': 'application/json', Authorization: 'Bearer token_user_a' };
    const headersB = { 'Content-Type': 'application/json', Authorization: 'Bearer token_user_b' };

    // 1. User A starts a slow run and simulates browser reload by aborting client fetch mid-flight
    const clientAbort = new AbortController();
    const detachedReqPromise = fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: headersA,
      signal: clientAbort.signal,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_reload_1',
        contextXml: '<task>RELOAD_DETACHED_RUN</task>'
      })
    }).catch(() => null);

    await slowRunStarted;
    clientAbort.abort();
    await detachedReqPromise;
    await new Promise((r) => setTimeout(r, 40));

    // 2. Reloaded browser for User A queries GET /api/agent/runs -> sees status='running' with startedAt
    const activeRunsResA = await fetch(`${srv.baseUrl}/api/agent/runs`, { headers: headersA });
    assert.equal(activeRunsResA.status, 200);
    const activeRunsA = (await activeRunsResA.json()) as {
      ok: boolean;
      serverTimeMs: number;
      runs: Array<{ runId: string; channelId: string; agentId: string; status: string; startedAt: number }>;
    };
    assert.equal(activeRunsA.ok, true);
    assert.equal(activeRunsA.runs.length, 1);
    assert.equal(activeRunsA.runs[0].status, 'running');
    assert.equal(activeRunsA.runs[0].channelId, 'ch_reload_1');
    assert.equal(activeRunsA.runs[0].agentId, 'research');
    assert.ok(activeRunsA.runs[0].startedAt > 0);
    const trackedRunId = activeRunsA.runs[0].runId;

    // 3. User B isolation: User B cannot see, ack, or cancel User A's run
    const activeRunsResB = await fetch(`${srv.baseUrl}/api/agent/runs`, { headers: headersB });
    const activeRunsB = (await activeRunsResB.json()) as { runs: unknown[] };
    assert.equal(activeRunsB.runs.length, 0);

    const cancelByB = await fetch(`${srv.baseUrl}/api/agent/cancel`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ channelId: 'ch_reload_1', agentId: 'research', itemId: null })
    });
    const cancelByBBody = (await cancelByB.json()) as { cancelled: boolean };
    assert.equal(cancelByBBody.cancelled, false);

    // 4. Duplicate POST /api/agent/run while active returns 409 WITH activeRun metadata so UI can attach
    const dupRes = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_reload_1',
        contextXml: '<task>RELOAD_DETACHED_RUN_RETRY</task>'
      })
    });
    assert.equal(dupRes.status, 409);
    const dupBody = (await dupRes.json()) as {
      errorType: string;
      activeRun: { runId: string; status: string; agentId: string; channelId: string } | null;
    };
    assert.equal(dupBody.errorType, 'CONCURRENT_RUN');
    assert.equal(dupBody.activeRun?.runId, trackedRunId);
    assert.equal(dupBody.activeRun?.status, 'running');

    // 5. Detached run finishes on server -> GET /api/agent/runs delivers completed result
    resolveSlowRun();
    await new Promise((r) => setTimeout(r, 60));

    const completedResA = await fetch(`${srv.baseUrl}/api/agent/runs`, { headers: headersA });
    const completedBodyA = (await completedResA.json()) as {
      runs: Array<{ runId: string; status: string; result?: { core?: { niche_summary?: string } } }>;
    };
    assert.equal(completedBodyA.runs.length, 1);
    assert.equal(completedBodyA.runs[0].runId, trackedRunId);
    assert.equal(completedBodyA.runs[0].status, 'completed');
    assert.equal(completedBodyA.runs[0].result?.core?.niche_summary, 'Tóm tắt ngách kiểm thử');

    // User B still cannot ack User A's completed run
    const ackByB = await fetch(`${srv.baseUrl}/api/agent/runs/ack`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ runId: trackedRunId })
    });
    const ackByBBody = (await ackByB.json()) as { acknowledged: boolean };
    assert.equal(ackByBBody.acknowledged, false);

    // User A acks completed run -> removed from registry
    const ackByA = await fetch(`${srv.baseUrl}/api/agent/runs/ack`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ runId: trackedRunId })
    });
    const ackByABody = (await ackByA.json()) as { acknowledged: boolean };
    assert.equal(ackByABody.acknowledged, true);

    const afterAckRes = await fetch(`${srv.baseUrl}/api/agent/runs`, { headers: headersA });
    const afterAckBody = (await afterAckRes.json()) as { runs: unknown[] };
    assert.equal(afterAckBody.runs.length, 0);

    // 6. Normal connected run leaves zero lingering records in /api/agent/runs
    const normalRes = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_normal_1',
        contextXml: '<task>NORMAL_RUN</task>'
      })
    });
    assert.equal(normalRes.status, 200);
    const afterNormalRes = await fetch(`${srv.baseUrl}/api/agent/runs`, { headers: headersA });
    const afterNormalBody = (await afterNormalRes.json()) as { runs: unknown[] };
    assert.equal(afterNormalBody.runs.length, 0);

    // 7. Explicit POST /api/agent/cancel after reload aborts active run and allows immediate retry
    const cancelAbort = new AbortController();
    const cancelReqPromise = fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: headersA,
      signal: cancelAbort.signal,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_cancel_1',
        contextXml: '<task>CANCEL_DETACHED_RUN</task>'
      })
    }).catch(() => null);

    await cancelRunStarted;
    cancelAbort.abort();
    await cancelReqPromise;
    await new Promise((r) => setTimeout(r, 30));

    const cancelRes = await fetch(`${srv.baseUrl}/api/agent/cancel`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ channelId: 'ch_cancel_1', agentId: 'research', itemId: null })
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as { ok: boolean; cancelled: boolean };
    assert.equal(cancelBody.ok, true);
    assert.equal(cancelBody.cancelled, true);

    const retryAfterCancel = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_cancel_1',
        contextXml: '<task>RETRY_AFTER_CANCEL</task>'
      })
    });
    assert.equal(retryAfterCancel.status, 200);
    if (releaseCancelRun) releaseCancelRun();
  } finally {
    await srv.close();
  }
});

test('3-tier Step 6b pipeline: Auto-Patch 0 token + max 1-pass Auto Surgical Self-Repair + Safe Fallback + manual surgicalRepairInput', async () => {
  const upstream6a = {
    core: {
      visual_style_guide: 'Warm 35mm cinema still',
      character_consistency_notes: 'Keep CHAR_01 and CHAR_02 consistent',
      cast_sheet: [
        {
          code: 'CHAR_01',
          name: 'Lan',
          role_vi: 'Nữ chính',
          visual_dna_vi: 'Nữ 28 tuổi',
          visual_dna_en: '28-year-old Vietnamese woman',
          default_outfit_en: 'cream blouse',
          signature_props_en: ''
        },
        {
          code: 'CHAR_02',
          name: 'Minh',
          role_vi: 'Nam chính',
          visual_dna_vi: 'Nam 32 tuổi',
          visual_dna_en: '32-year-old Vietnamese man',
          default_outfit_en: 'navy shirt',
          signature_props_en: ''
        }
      ],
      scene_bible: [
        {
          id: 'LOC_01',
          name_vi: 'Phòng khách',
          setting_dna_en: 'cozy living room',
          lighting_time_en: 'warm evening tungsten',
          key_props_en: 'wooden table',
          color_palette_en: 'warm oak'
        }
      ]
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        base_prompt_en: 'Medium shot of CHAR_01 in LOC_01, zero text',
        overlay_text_vi: 'Tập 1',
        text_position: 'top_safe',
        composition_notes: 'Clean top',
        characters_present: ['CHAR_01'],
        location_id: 'LOC_01'
      },
      scene_images: [
        {
          scene: 1,
          shot_code: '1A',
          is_scene_anchor: true,
          camera_angle: 'medium_two_shot',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          spatial_blocking: 'CHAR_01 on frame left, CHAR_02 on frame right',
          base_prompt_en: 'Medium two-shot of CHAR_01 on frame left and CHAR_02 on frame right, zero text',
          overlay_text_vi: 'Mở đầu',
          text_position: 'bottom_safe',
          visual_goal: 'Thoại mở đầu'
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const flawed6b = {
    core: {
      pacing_plan: 'Nhịp 5 giây',
      audio_direction: 'Giọng nữ và giọng nam tự nhiên'
    },
    platform: {
      voiceover: {
        voice_preset: 'Kore',
        speaking_style_prompt: 'Giọng nữ Lan nhẹ nhàng và giọng nam Minh trầm ấm.',
        clean_text_vi: 'Sai lời thoại cũ',
        estimated_duration_sec: 99
      },
      background_music: {
        lyria_prompt_en: 'soft acoustic piano underscore, no vocals',
        bpm: 90,
        mood: 'ấm áp',
        ducking_gain: 0.18
      },
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01', 'CHAR_02'],
          duration_sec: 5,
          camera_movement: 'Static locked camera',
          motion_prompt_en:
            'Hold exact Start Frame framing. CHAR_01 on frame left wipes face while speaking to CHAR_02 on frame right.',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          delivery_tone_en: 'calm',
          spoken_line_vi: 'Anh nghe em nói nhé.',
          on_screen_caption_vi: 'none'
        }
      ],
      assembly_notes: 'Ghép 1A.'
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  const repaired6b = {
    ...flawed6b,
    platform: {
      ...flawed6b.platform,
      scene_clips: [
        {
          ...flawed6b.platform.scene_clips[0],
          motion_prompt_en:
            'CHAR_01 on frame left nods slightly while speaking calmly toward CHAR_02 on frame right.'
        }
      ]
    }
  };

  let callCountRepairSuccess = 0;
  let callCountFallback = 0;
  let callCountManualRepair = 0;
  let capturedRepairPrompt = '';

  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async (params) => {
      if (params.contents.includes('CASE_AUTO_REPAIR_SUCCESS')) {
        callCountRepairSuccess += 1;
        return {
          text: JSON.stringify(flawed6b),
          groundingSources: [],
          finishReason: 'STOP'
        };
      }
      if (params.contents.includes('CASE_AUTO_REPAIR_FALLBACK')) {
        callCountFallback += 1;
        return {
          text: JSON.stringify(flawed6b),
          groundingSources: [],
          finishReason: 'STOP'
        };
      }
      if (params.contents.includes('<surgical_repair_task>')) {
        capturedRepairPrompt = params.contents;
        if (callCountFallback > 0 && callCountManualRepair === 0 && callCountRepairSuccess === 2) {
          // Simulate failed repair API on fallback case
          callCountFallback += 1;
          const err = new Error('400 INVALID_ARGUMENT: simulated repair failure') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        if (callCountManualRepair > 0) {
          callCountManualRepair += 1;
          return {
            text: JSON.stringify(repaired6b),
            groundingSources: [],
            finishReason: 'STOP'
          };
        }
        callCountRepairSuccess += 1;
        return {
          text: JSON.stringify(repaired6b),
          groundingSources: [],
          finishReason: 'STOP'
        };
      }
      return { text: validResearchJson, groundingSources: [], finishReason: 'STOP' };
    }
  });

  try {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid_allowed_token'
    };

    // 1. Auto-Patch + 1-pass Auto Surgical Repair succeeds (exactly 2 Gemini calls: 1 run + 1 repair)
    const res1 = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        agentId: 'video_gen',
        channelId: 'ch_3tier_1',
        itemId: 'item_1',
        contextXml: '<task>CASE_AUTO_REPAIR_SUCCESS</task>',
        upstreamImageGenResult: upstream6a
      })
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as {
      ok: boolean;
      result: { core: { quality_audit_meta?: { autoRepairedByAi: boolean; repairPassesUsed: number; remainingErrorCount: number } }; platform: { voiceover: { clean_text_vi: string; estimated_duration_sec: number }; scene_clips: Array<{ motion_prompt_en: string; on_screen_caption_vi: string }> } };
      qualityReport: { autoRepairedByAi: boolean; repairPassesUsed: number; remainingErrorCount: number };
    };
    assert.equal(body1.ok, true);
    assert.equal(callCountRepairSuccess, 2);
    assert.equal(body1.qualityReport.autoRepairedByAi, true);
    assert.equal(body1.qualityReport.repairPassesUsed, 1);
    assert.equal(body1.qualityReport.remainingErrorCount, 0);
    assert.equal(body1.result.platform.voiceover.clean_text_vi, 'Anh nghe em nói nhé.');
    assert.equal(body1.result.platform.voiceover.estimated_duration_sec, 5);
    assert.equal(body1.result.platform.scene_clips[0].on_screen_caption_vi, '');
    assert.equal(capturedRepairPrompt.includes('quality_audit_meta'), false);

    // 2. Safe Fallback: when 1-pass repair throws API error, still returns HTTP 200 with Auto-Patched original
    const res2 = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        agentId: 'video_gen',
        channelId: 'ch_3tier_2',
        itemId: 'item_2',
        contextXml: '<task>CASE_AUTO_REPAIR_FALLBACK</task>',
        upstreamImageGenResult: upstream6a
      })
    });
    assert.equal(res2.status, 200);
    const body2 = (await res2.json()) as {
      ok: boolean;
      result: { platform: { voiceover: { clean_text_vi: string; estimated_duration_sec: number }; scene_clips: Array<{ motion_prompt_en: string }> } };
      qualityReport: { autoRepairedByAi: boolean; repairFallbackUsed: boolean; remainingErrorCount: number };
    };
    assert.equal(body2.ok, true);
    assert.equal(callCountFallback, 2);
    assert.equal(body2.qualityReport.autoRepairedByAi, false);
    assert.equal(body2.qualityReport.repairFallbackUsed, true);
    assert.equal(body2.qualityReport.remainingErrorCount, 1);
    // Original was still Auto-Patched (0 token)!
    assert.equal(body2.result.platform.voiceover.clean_text_vi, 'Anh nghe em nói nhé.');
    assert.equal(body2.result.platform.voiceover.estimated_duration_sec, 5);
    assert.equal(body2.result.platform.scene_clips[0].motion_prompt_en.includes('Hold exact Start Frame'), false);

    // 3. Manual "Tự vá bằng AI" button (surgicalRepairInput) calls Gemini exactly 1 time
    callCountManualRepair = 1;
    const res3 = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        agentId: 'video_gen',
        channelId: 'ch_3tier_3',
        itemId: 'item_3',
        upstreamImageGenResult: upstream6a,
        surgicalRepairInput: {
          currentResult: flawed6b,
          includeWarnings: true
        }
      })
    });
    assert.equal(res3.status, 200);
    const body3 = (await res3.json()) as {
      ok: boolean;
      qualityReport: { autoRepairedByAi: boolean; repairPassesUsed: number; remainingErrorCount: number };
    };
    assert.equal(body3.ok, true);
    assert.equal(callCountManualRepair, 2); // started at 1 -> incremented once = 1 Gemini call
    assert.equal(body3.qualityReport.autoRepairedByAi, true);
    assert.equal(body3.qualityReport.repairPassesUsed, 1);
    assert.equal(body3.qualityReport.remainingErrorCount, 0);
  } finally {
    await srv.close();
  }
});

test('ALLOWED_EMAILS="*" allows verified Google emails without granting admin and blocks unverified emails', async () => {
  const wildcardVerifier = async (token: string) => {
    if (token === 'verified_guest') {
      return { uid: 'uid_guest', email: 'guest@gmail.com', emailVerified: true };
    }
    if (token === 'unverified_guest') {
      return { uid: 'uid_unverified', email: 'unverified@gmail.com', emailVerified: false };
    }
    if (token === 'admin_user') {
      return { uid: 'uid_admin', email: 'ngoclinhthai8@gmail.com', emailVerified: true };
    }
    throw new Error('Invalid token');
  };

  const srv = await startTestServer({
    tokenVerifier: wildcardVerifier,
    initialConfig: {
      allowedEmails: ['*'],
      adminEmail: 'ngoclinhthai8@gmail.com'
    }
  });

  try {
    const guestRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      headers: { Authorization: 'Bearer verified_guest' }
    });
    assert.equal(guestRes.status, 200);
    const guestBody = (await guestRes.json()) as { authenticated: boolean; email: string; isAdmin: boolean };
    assert.equal(guestBody.authenticated, true);
    assert.equal(guestBody.email, 'guest@gmail.com');
    assert.equal(guestBody.isAdmin, false);

    const adminRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      headers: { Authorization: 'Bearer admin_user' }
    });
    assert.equal(adminRes.status, 200);
    const adminBody = (await adminRes.json()) as { isAdmin: boolean };
    assert.equal(adminBody.isAdmin, true);

    const unverifiedRes = await fetch(`${srv.baseUrl}/api/auth/verify`, {
      headers: { Authorization: 'Bearer unverified_guest' }
    });
    assert.equal(unverifiedRes.status, 403);
    const unverifiedBody = (await unverifiedRes.json()) as { code: string };
    assert.equal(unverifiedBody.code, 'FORBIDDEN_EMAIL');
  } finally {
    await srv.close();
  }
});

test('Wave 2: enrichTarget="packaging" reuses /api/script/enrich-raw, respects tier model, and never falls back silently', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const apiDirEntries = fs.readdirSync(path.resolve(process.cwd(), 'api'));
  assert.deepEqual(apiDirEntries, ['index.js']);

  const capturedModels: string[] = [];
  let shouldFail = false;

  const srv = await startTestServer({
    tokenVerifier: mockTokenVerifier,
    geminiGenerator: async (params) => {
      capturedModels.push(params.model);
      if (shouldFail) {
        throw new Error('Upstream model rejected request');
      }
      return {
        text: JSON.stringify({
          hookVariants: ['Hook A/B mở màn gay cấn 1', 'Hook A/B mở màn gay cấn 2'],
          captionOptions: [
            'Góc kịch tính: Đêm giao thừa nghẹt thở!',
            'Góc kể chuyện: Một câu kiêng kỵ khiến cả nhà đứng tim. Bạn chọn phe nào?',
            'Góc tối giản: Đừng để định kiến thắng tình thân!'
          ],
          rationaleNote: 'Tối ưu 2 biến thể hook để A/B test trên Reels.'
        }),
        groundingSources: []
      };
    }
  });

  try {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid_allowed_token'
    };

    const okRes = await fetch(`${srv.baseUrl}/api/script/enrich-raw`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        enrichTarget: 'packaging',
        tier: 'pro',
        topic: 'Đêm giao thừa giữ con dâu',
        keyMessage: 'Tình thương quan trọng hơn định kiến.',
        cta: 'Bạn chọn cách nào?',
        hooks: ['Hook gốc'],
        captionOptions: ['Cap gốc 1', 'Cap gốc 2', 'Cap gốc 3'],
        coverText: 'Chặn cửa đêm tết',
        discussionQuestion: 'Bạn chọn cách nào?',
        channelName: 'Chuyện Gia Đình',
        platformName: 'Facebook',
        contentGenre: 'short_film_drama',
        storySummary: 'Lan đau bụng, Bà Tuyết chặn cửa rồi hối hận.'
      })
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      enrichTarget: string;
      modelUsed: string;
      enrichment: {
        hookVariants: string[];
        captionOptions: string[];
        rationaleNote: string;
      };
    };
    assert.equal(okBody.ok, true);
    assert.equal(okBody.enrichTarget, 'packaging');
    assert.equal(okBody.enrichment.hookVariants.length, 2);
    assert.equal(okBody.enrichment.captionOptions.length, 3);
    assert.equal(capturedModels.length, 1);
    assert.equal(okBody.modelUsed, capturedModels[0]);

    // Khi lỗi, KHÔNG được gọi model dự phòng ngầm (chỉ gọi đúng 1 lần)
    shouldFail = true;
    const beforeFailCalls = capturedModels.length;
    const failRes = await fetch(`${srv.baseUrl}/api/script/enrich-raw`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        enrichTarget: 'packaging',
        tier: 'flash',
        topic: 'Đêm giao thừa giữ con dâu',
        captionOptions: ['Cap gốc 1']
      })
    });
    assert.equal(failRes.status, 502);
    const failBody = (await failRes.json()) as { ok: boolean; error: string };
    assert.equal(failBody.ok, false);
    assert.ok(failBody.error.includes('không tự động fallback'));
    assert.equal(capturedModels.length, beforeFailCalls + 1);
  } finally {
    await srv.close();
  }
});
