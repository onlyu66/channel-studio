import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  buildGoogleSearchLookupUrl,
  classifySourcesForDisplay,
  extractGroundingSourcesFromMetadata,
  normalizeAndValidateExternalUrl,
  reconcileAgentGroundingSources,
  resolveGroundingRedirectUrls,
  sanitizeResearchCompetitorUrls
} from './groundingSources';
import { createApiRouter } from '../server/apiHandler';

test('G1 — normalizeAndValidateExternalUrl chấp nhận URL thực tế và chặn chuỗi chữ/placeholder/fake', () => {
  const valid1 = normalizeAndValidateExternalUrl('https://creators.facebook.com/tools/reels.');
  assert.equal(valid1.valid, true);
  assert.equal(valid1.normalizedUrl, 'https://creators.facebook.com/tools/reels');
  assert.equal(valid1.domain, 'creators.facebook.com');

  const validBracketed = normalizeAndValidateExternalUrl('<https://www.youtube.com/watch?v=abc123>');
  assert.equal(validBracketed.valid, true);
  assert.equal(validBracketed.domain, 'youtube.com');

  // Chặn toàn bộ chuỗi không phải link web thực tế
  const badInputs = [
    '',
    'Hồ sơ nền tảng Facebook',
    'Nguồn nội bộ',
    'N/A',
    'facebook.com/creators',
    'javascript:alert(1)',
    'https://example.com/fake',
    'https://www.domain.com/article',
    'https://placeholder.com/test',
    'https://localhost:3000/page',
    'https://facebook.com/...',
    'https://tiktok.com/@{username}'
  ];
  for (const raw of badInputs) {
    const res = normalizeAndValidateExternalUrl(raw);
    assert.equal(res.valid, false, `Phải từ chối chuỗi không hợp lệ: "${raw}"`);
  }
});

test('G2 — extractGroundingSourcesFromMetadata trích xuất đầy đủ web, retrievedContext và maps', () => {
  const sources = extractGroundingSourcesFromMetadata({
    groundingChunks: [
      {
        web: {
          uri: 'https://support.google.com/youtube/answer/10059070?utm_source=test',
          title: 'YouTube Shorts Monetization Policies'
        }
      },
      {
        web: {
          uri: 'https://support.google.com/youtube/answer/10059070',
          title: 'Duplicate URL without utm'
        }
      },
      {
        retrievedContext: {
          uri: 'https://developers.facebook.com/docs/reels-publishing-api/',
          title: 'Meta Reels Publishing API'
        }
      },
      {
        maps: {
          uri: 'https://maps.google.com/?cid=123456',
          title: 'Studio Cafe HCM',
          placeAnswerSources: {
            reviewSnippets: [
              {
                uri: 'https://www.google.com/maps/reviews/data=abc',
                title: 'Đánh giá Studio Cafe'
              }
            ]
          }
        }
      }
    ]
  });

  assert.equal(sources.length, 4);
  assert.equal(sources[0].verified, true);
  assert.equal(sources[0].origin, 'google_search');
  assert.equal(sources[0].domain, 'support.google.com');
  assert.equal(sources[2].origin, 'google_maps');
});

test('G3 — resolveGroundingRedirectUrls giải mã vertexaisearch redirect sang URL gốc vĩnh viễn và fallback an toàn khi lỗi', async () => {
  const redirect1 =
    'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ_FAKE_TOKEN_1';
  const redirect2 =
    'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ_FAKE_TOKEN_2';
  const redirectTimeout =
    'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ_TIMEOUT';

  const mockFetch = (async (input: string | URL) => {
    const urlStr = String(input);
    if (urlStr === redirect1 || urlStr === redirect2) {
      return new Response(null, {
        status: 302,
        headers: {
          location: 'https://www.facebook.com/business/help/169845596919485'
        }
      });
    }
    throw new Error('Network timeout');
  }) as unknown as typeof fetch;

  const resolved = await resolveGroundingRedirectUrls(
    [
      { title: 'facebook.com', url: redirect1, verified: true, origin: 'google_search' },
      { title: 'facebook.com', url: redirect2, verified: true, origin: 'google_search' },
      { title: 'vnexpress.net', url: redirectTimeout, verified: true, origin: 'google_search' }
    ],
    { fetchImpl: mockFetch, timeoutMs: 500 }
  );

  // redirect1 và redirect2 trỏ cùng 1 bài viết nên được khử trùng thành 1 link đích thật
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].url, 'https://www.facebook.com/business/help/169845596919485');
  assert.equal(resolved[0].domain, 'facebook.com');
  assert.equal(resolved[0].verified, true);
  // redirectTimeout lỗi mạng vẫn giữ nguyên link grounding gốc để không mất nguồn
  assert.equal(resolved[1].url, redirectTimeout);
  assert.equal(resolved[1].verified, true);
});

test('G4 — reconcileAgentGroundingSources chặn nguồn bịa khi tắt Search và ưu tiên tuyệt đối nguồn Grounding thật khi bật Search', () => {
  // 1. Agent tắt Search -> xóa sạch nguồn AI tự bịa
  const noSearchSources = reconcileAgentGroundingSources({
    searchEnabled: false,
    groundingSources: [],
    modelSources: [
      { title: 'Meta Guide', url: 'https://facebook.com/creators' },
      { title: 'Giả định', url: 'Hồ sơ nền tảng' }
    ]
  });
  assert.deepEqual(noSearchSources, []);

  // 2. Agent bật Search & có nguồn Grounding thật -> CHỈ giữ nguồn Grounding thật, bỏ hoàn toàn nguồn AI tự viết thêm
  const groundedSources = reconcileAgentGroundingSources({
    searchEnabled: true,
    groundingSources: [
      {
        title: 'facebook.com',
        url: 'https://www.facebook.com/business/help/169845596919485',
        domain: 'facebook.com',
        verified: true,
        origin: 'google_search'
      }
    ],
    modelSources: [
      {
        title: 'Hướng dẫn chính thức Facebook Reels',
        url: 'https://www.facebook.com/business/help/169845596919485'
      },
      {
        title: 'Link AI tự bịa không có trong Search',
        url: 'https://www.tiktok.com/@kenh_ao_tuong_khong_ton_tai'
      }
    ]
  });
  assert.equal(groundedSources.length, 1);
  assert.equal(groundedSources[0].url, 'https://www.facebook.com/business/help/169845596919485');
  assert.equal(groundedSources[0].title, 'Hướng dẫn chính thức Facebook Reels');
  assert.equal(groundedSources[0].verified, true);
  assert.equal(groundedSources[0].origin, 'google_search');

  // 3. Agent bật Search nhưng API không trả groundingChunks -> lọc sạch URL giả/chữ thường, đánh dấu model_cited (verified: false)
  const fallbackCited = reconcileAgentGroundingSources({
    searchEnabled: true,
    groundingSources: [],
    modelSources: [
      { title: 'Link giả', url: 'https://example.com/fake' },
      { title: 'Chữ thường', url: 'Nghiên cứu thị trường' },
      { title: 'Nguồn hợp lệ', url: 'https://developers.facebook.com/docs/reels' }
    ]
  });
  assert.equal(fallbackCited.length, 1);
  assert.equal(fallbackCited[0].verified, false);
  assert.equal(fallbackCited[0].origin, 'model_cited');
});

test('G5 — sanitizeResearchCompetitorUrls xóa URL giả định của đối thủ và tự khớp với nguồn Google Search thật', () => {
  const sanitized = sanitizeResearchCompetitorUrls(
    {
      core: {},
      platform: {
        competitors: [
          { name: 'Kênh A Thật', url: 'https://www.youtube.com/@KenhAThat', format: 'video' },
          { name: 'Excel Thực Chiến VN', url: 'https://example.com/fake-excel', format: 'reels' },
          { name: 'Kênh Không Có Link', url: 'Chưa rõ link', format: 'reels' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    [
      {
        title: 'Excel Thực Chiến VN - YouTube',
        url: 'https://www.youtube.com/@ExcelThucChienVN',
        domain: 'youtube.com',
        verified: true,
        origin: 'google_search'
      }
    ]
  );

  const comps = sanitized.platform.competitors as Array<Record<string, string>>;
  assert.equal(comps[0].url, 'https://www.youtube.com/@KenhAThat');
  assert.equal(comps[1].url, 'https://www.youtube.com/@ExcelThucChienVN');
  assert.equal(comps[2].url, '');
  assert.equal(
    buildGoogleSearchLookupUrl('Kênh Không Có Link', 'Facebook'),
    'https://www.google.com/search?q=K%C3%AAnh%20Kh%C3%B4ng%20C%C3%B3%20Link%20Facebook'
  );
});

test('G6 — classifySourcesForDisplay tách nguồn xác thực vs AI trích dẫn và lọc an toàn nguồn lỗi cũ', () => {
  const classified = classifySourcesForDisplay([
    {
      title: 'Meta Help Center',
      url: 'https://www.facebook.com/business/help/123',
      verified: true,
      origin: 'google_search'
    },
    {
      title: 'Old AI cited link',
      url: 'https://vnexpress.net/bai-viet-1.html'
    },
    {
      title: 'Broken old source',
      url: 'Hồ sơ nền tảng'
    },
    {
      title: 'Placeholder old source',
      url: 'https://example.com/placeholder'
    }
  ]);

  assert.equal(classified.verifiedSources.length, 1);
  assert.equal(classified.unverifiedCitedSources.length, 1);
  assert.equal(classified.droppedInvalidCount, 2);
});

test('G7 — Server /api/agent/run giữ nguyên Google Search khi retry 503/JSON và không để rò rỉ nguồn bịa ở agent tắt Search', async () => {
  let researchCalls = 0;
  const searchFlagsSeen: boolean[] = [];

  const { router } = createApiRouter({
    tokenVerifier: async () => ({
      uid: 'u_grounding',
      email: 'ngoclinhthai8@gmail.com',
      emailVerified: true
    }),
    geminiGenerator: async (params) => {
      if (params.agentId === 'research') {
        researchCalls += 1;
        searchFlagsSeen.push(params.search);
        // Lần 1 gặp 503 tạm thời -> lần 2 phải GIỮ NGUYÊN search: true trên đúng model đã cấu hình!
        if (researchCalls === 1) {
          const err = new Error('503 UNAVAILABLE high demand') as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        // Lần 2 trả về JSON thiếu trường nhưng có groundingSources thật -> lần 3 retry schema vẫn phải giữ groundingSources từ lần 2!
        if (researchCalls === 2) {
          return {
            text: '{"core": {"niche_summary": "Thiếu trường"}, "platform": {}}',
            groundingSources: [
              {
                title: 'Meta Reels Official',
                url: 'https://creators.facebook.com/tools/reels',
                domain: 'creators.facebook.com',
                verified: true,
                origin: 'google_search'
              }
            ],
            searchQueryCount: 2,
            finishReason: 'STOP'
          };
        }
        return {
          text: JSON.stringify({
            core: {
              niche_summary: 'Tóm tắt ngách',
              audience_pain_points: ['Đau 1'],
              content_angles: [{ title: 'Góc 1', why_it_works: 'Rõ', suggested_format_id: 'reels' }]
            },
            platform: {
              competitors: [
                {
                  name: 'Đối thủ giả định',
                  url: 'https://example.com/dead',
                  format: 'reels',
                  frequency: '3/tuần',
                  what_works: 'Tốt',
                  gap: 'Thiếu'
                }
              ],
              format_trends: ['Reels']
            },
            assumptions: [],
            verify_next: [],
            sources: [
              { title: 'Fake AI link', url: 'https://tiktok.com/@hallucinated_source' },
              { title: 'Broken text', url: 'Nội bộ' }
            ]
          }),
          groundingSources: [],
          searchQueryCount: 0,
          finishReason: 'STOP'
        };
      }

      // Strategy (search: false): trả về nguồn AI tự bịa -> server phải lọc sạch thành []
      return {
        text: JSON.stringify({
          core: {
            audience_persona: 'P',
            positioning: 'Pos',
            name_options: ['A'],
            slogan: 'S',
            tone_guide: 'T',
            pillars: [{ name: 'P1', ratio: '100%', description: 'D' }]
          },
          platform: {
            profile_setup: { display_name: 'N', bio: 'B', avatar_cover_notes: 'C' },
            format_mix: [{ format_id: 'reels', ratio: '100%' }],
            roadmap: {
              d30: { goal: 'G', kpis: [] },
              d60: { goal: 'G', kpis: [] },
              d90: { goal: 'G', kpis: [] }
            }
          },
          assumptions: [],
          verify_next: [],
          sources: [{ title: 'Nguồn tự bịa khi tắt Search', url: 'https://facebook.com/fake' }]
        }),
        groundingSources: [],
        finishReason: 'STOP'
      };
    }
  });

  const app = express();
  app.use(express.json());
  app.use('/api', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    // Test 1: Research sau 503 + retry schema vẫn giữ search=true và giữ đúng nguồn Grounding thật
    const r1 = await fetch(`${baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock_token'
      },
      body: JSON.stringify({
        agentId: 'research',
        contextXml: '<task>Nghiên cứu ngách</task>'
      })
    });
    assert.equal(r1.status, 200);
    const body1 = (await r1.json()) as {
      result: {
        sources: Array<{ url: string; verified?: boolean; origin?: string }>;
        platform: { competitors: Array<{ url: string }> };
      };
    };

    assert.deepEqual(searchFlagsSeen, [true, true, true]);
    assert.equal(body1.result.sources.length, 1);
    assert.equal(body1.result.sources[0].url, 'https://creators.facebook.com/tools/reels');
    assert.equal(body1.result.sources[0].verified, true);
    assert.equal(body1.result.platform.competitors[0].url, '');

    // Test 2: Strategy (search: false) phải trả sources = [] dù LLM tự chèn link vào JSON
    const r2 = await fetch(`${baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock_token'
      },
      body: JSON.stringify({
        agentId: 'strategy',
        contextXml: '<task>Chiến lược kênh</task>'
      })
    });
    assert.equal(r2.status, 200);
    const body2 = (await r2.json()) as { result: { sources: unknown[] } };
    assert.deepEqual(body2.result.sources, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
