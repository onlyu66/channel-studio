import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  CLIENT_GEMINI_MODELS_CACHE_TTL_MS,
  clearGeminiModelsClientCacheForTest,
  fetchGeminiModelsCached,
  invalidateGeminiModelsClientCache
} from './geminiModelsCache';
import { createApiRouter, type GeminiGenerateResult } from '../server/apiHandler';
import { shouldRetryGeminiTtsError } from '../server/mediaHandler';
import {
  DRIVE_RECONCILE_COOLDOWN_MS,
  clearLocalMediaStoreForTest,
  reconcileChannelDriveAssets
} from '../services/driveUploadQueue';
import {
  revokeCachedDriveToken,
  setDriveAccessToken
} from '../services/googleDriveService';
import type { GeminiModelsDiscoveryResponse } from '../types/domain';

async function startTestServer(router: express.Router): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}

function createFakeModelsPayload(tag: string): GeminiModelsDiscoveryResponse {
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    fromCache: false,
    totalModels: 1,
    textAgentCount: 1,
    imageGenCount: 0,
    ttsCount: 0,
    musicCount: 0,
    mediaCount: 0,
    currentConfig: {
      modelPro: `gemini-pro-${tag}`,
      modelFlash: 'gemini-2.5-flash',
      modelLite: 'gemini-2.5-flash-lite',
      modelImage: 'gemini-2.5-flash-image',
      modelTts: 'gemini-2.5-flash-preview-tts',
      modelMusic: 'lyria-realtime-exp',
      envModels: {
        modelPro: 'gemini-2.5-pro',
        modelFlash: 'gemini-2.5-flash',
        modelLite: 'gemini-2.5-flash-lite',
        modelImage: 'gemini-2.5-flash-image',
        modelTts: 'gemini-2.5-flash-preview-tts',
        modelMusic: 'lyria-realtime-exp'
      },
      runtimeOverrideActive: false
    },
    recommendations: {} as GeminiModelsDiscoveryResponse['recommendations'],
    suggestedEnvSnippet: '',
    models: []
  };
}

test('Q1 — Client fetchGeminiModelsCached gộp đồng thời & giữ cache 15 phút (tránh spam /api/gemini/models)', async () => {
  clearGeminiModelsClientCacheForTest();
  assert.ok(CLIENT_GEMINI_MODELS_CACHE_TTL_MS >= 15 * 60 * 1000);

  let fetchCalls = 0;
  const urlsCalled: string[] = [];
  let fakeNow = 1_000_000;

  const mockFetcher = async (url: string) => {
    fetchCalls += 1;
    urlsCalled.push(url);
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true,
      status: 200,
      json: async () => createFakeModelsPayload(`call-${fetchCalls}`)
    };
  };

  // 3 panel mount cùng lúc (CleanFrame + Phonic + ModelDiscovery) -> chỉ bắn 1 HTTP request
  const [a, b, c] = await Promise.all([
    fetchGeminiModelsCached({ fetcher: mockFetcher, nowMs: () => fakeNow }),
    fetchGeminiModelsCached({ fetcher: mockFetcher, nowMs: () => fakeNow }),
    fetchGeminiModelsCached({ fetcher: mockFetcher, nowMs: () => fakeNow })
  ]);
  assert.equal(fetchCalls, 1);
  assert.equal(a?.currentConfig.modelPro, 'gemini-pro-call-1');
  assert.equal(b?.currentConfig.modelPro, 'gemini-pro-call-1');
  assert.equal(c?.currentConfig.modelPro, 'gemini-pro-call-1');

  // Sau 5 phút vẫn trả từ cache (0 HTTP request mới)
  fakeNow += 5 * 60 * 1000;
  const d = await fetchGeminiModelsCached({ fetcher: mockFetcher, nowMs: () => fakeNow });
  assert.equal(fetchCalls, 1);
  assert.equal(d?.currentConfig.modelPro, 'gemini-pro-call-1');

  // Hủy cache sau khi admin đổi phân tầng -> gọi lại bình thường
  invalidateGeminiModelsClientCache();
  const e = await fetchGeminiModelsCached({ fetcher: mockFetcher, nowMs: () => fakeNow });
  assert.equal(fetchCalls, 2);
  assert.equal(e?.currentConfig.modelPro, 'gemini-pro-call-2');

  // Người dùng bấm nút "Làm mới" (forceRefresh=true) -> gọi ngay ?refresh=1
  const f = await fetchGeminiModelsCached({
    forceRefresh: true,
    fetcher: mockFetcher,
    nowMs: () => fakeNow
  });
  assert.equal(fetchCalls, 3);
  assert.equal(urlsCalled[2], '/api/gemini/models?refresh=1');
  assert.equal(f?.currentConfig.modelPro, 'gemini-pro-call-3');

  clearGeminiModelsClientCacheForTest();
});

test('Q2 — Server GET /api/gemini/models gộp in-flight khi nhiều request vào lúc cache lạnh', async () => {
  let listerCalls = 0;
  const { router } = createApiRouter({
    tokenVerifier: async () => ({
      uid: 'u_quota_test',
      email: 'ngoclinhthai8@gmail.com',
      emailVerified: true
    }),
    modelLister: async () => {
      listerCalls += 1;
      await new Promise((r) => setTimeout(r, 35));
      return [
        {
          name: 'models/gemini-2.5-flash',
          displayName: 'Gemini 2.5 Flash',
          supportedGenerationMethods: ['generateContent']
        }
      ];
    }
  });

  const srv = await startTestServer(router);
  try {
    const authHeader = { Authorization: 'Bearer test-token' };
    const responses = await Promise.all([
      fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/gemini/models`, { headers: authHeader }).then((r) => r.json())
    ]);

    assert.equal(listerCalls, 1, '4 request đồng thời lúc cache lạnh chỉ được gọi ai.models.list() đúng 1 lần');
    assert.ok(responses.every((body) => body.ok === true));

    // Request có ?refresh=1 vẫn cho phép làm mới chủ động
    const forced = await fetch(`${srv.baseUrl}/api/gemini/models?refresh=1`, {
      headers: authHeader
    }).then((r) => r.json());
    assert.equal(forced.ok, true);
    assert.equal(listerCalls, 2);
  } finally {
    await srv.close();
  }
});

test('Q3 — Server /api/agent/run dừng ngay sau 1 lần gọi (0 retry) khi Google trả 429 plain-text dạng PerDay hoặc limit: 0', async () => {
  let generatorCalls = 0;

  const { router } = createApiRouter({
    tokenVerifier: async () => ({
      uid: 'u_quota_fastfail',
      email: 'ngoclinhthai8@gmail.com',
      emailVerified: true
    }),
    geminiGenerator: async (): Promise<GeminiGenerateResult> => {
      generatorCalls += 1;
      const err = new Error(
        '429 RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier exceeded'
      ) as Error & { status?: number };
      err.status = 429;
      throw err;
    }
  });

  const srv = await startTestServer(router);
  try {
    const res = await fetch(`${srv.baseUrl}/api/agent/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token'
      },
      body: JSON.stringify({
        agentId: 'research',
        channelId: 'ch_quota_fastfail',
        contextXml: '<context><channel>Test</channel></context>',
        systemInstruction: 'Return JSON only.',
        mode: 'full'
      })
    });
    assert.equal(res.status, 429);
    assert.equal(
      generatorCalls,
      1,
      'Lỗi 429 hết hạn mức ngày (PerDay) dạng plain-text phải dừng ngay sau 1 lần gọi, tuyệt đối không retry ngầm'
    );
  } finally {
    await srv.close();
  }
});

test('Q4 — Gemini TTS shouldRetryGeminiTtsError dừng ngay khi 429 là limit: 0 hoặc hết quota ngày (RPD)', () => {
  const zeroLimitErr = new Error(
    '429 RESOURCE_EXHAUSTED: Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-2.5-flash-preview-tts'
  );
  const dailyLimitErr = new Error(
    '429 RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier exceeded'
  );
  const perMinuteErr = new Error(
    '429 RESOURCE_EXHAUSTED: GenerateRequestsPerMinutePerProjectPerModel exceeded, retry in 2s'
  );
  const unavailableErr = new Error('503 Service Unavailable');
  const badRequestErr = new Error('400 INVALID_ARGUMENT: bad voice preset');

  assert.equal(shouldRetryGeminiTtsError(zeroLimitErr), false);
  assert.equal(shouldRetryGeminiTtsError(dailyLimitErr), false);
  assert.equal(shouldRetryGeminiTtsError(perMinuteErr), true);
  assert.equal(shouldRetryGeminiTtsError(unavailableErr), true);
  assert.equal(shouldRetryGeminiTtsError(badRequestErr), false);
});

test('Q5 — Google Drive silent reconcile cooldown tối thiểu 60 giây & chặn gọi lặp ngầm', async () => {
  assert.ok(DRIVE_RECONCILE_COOLDOWN_MS >= 60_000);
  clearLocalMediaStoreForTest();
  setDriveAccessToken('fake-drive-token', 1800);

  let driveFetchCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    driveFetchCount += 1;
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  }) as typeof fetch;

  try {
    const first = await reconcileChannelDriveAssets({ channelId: 'ch_cool_guard' });
    assert.equal(first.skippedReason, 'nothing_to_check');
    assert.equal(driveFetchCount, 0);

    // Gọi lại không force trong vòng 60s -> bị chặn ngay bởi cooldown
    const second = await reconcileChannelDriveAssets({ channelId: 'ch_cool_guard' });
    assert.equal(second.skippedReason, 'cooldown');
    assert.equal(driveFetchCount, 0);

    // Người dùng bấm nút thủ công (force: true) -> vẫn chạy ngay, không bị chặn bởi cooldown
    const forced = await reconcileChannelDriveAssets({
      channelId: 'ch_cool_guard',
      force: true
    });
    assert.notEqual(forced.skippedReason, 'cooldown');
  } finally {
    globalThis.fetch = originalFetch;
    revokeCachedDriveToken();
    clearLocalMediaStoreForTest();
  }
});

test('Q6 — Static guardrails: không còn bắn ngầm theo nhịp phút, không force reconcile khi mở drawer, không retry TTS trên transient timeout', () => {
  const root = process.cwd();
  const bannerSrc = fs.readFileSync(
    path.join(root, 'src/components/ChannelDriveStructureBanner.tsx'),
    'utf8'
  );
  const phase2Src = fs.readFileSync(path.join(root, 'src/components/Phase2Views.tsx'), 'utf8');
  const phonicSrc = fs.readFileSync(
    path.join(root, 'src/components/PhonicStudioPanel.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const dataSrc = fs.readFileSync(path.join(root, 'src/lib/data/index.ts'), 'utf8');

  assert.match(
    bannerSrc,
    /const justConnected = !prevConnected && status\.connected/,
    'ChannelDriveStructureBanner chỉ được đối soát Drive khi vừa chuyển từ ngắt kết nối sang kết nối, không chạy mỗi phút'
  );

  const openDrawerSlice = phase2Src.slice(
    phase2Src.indexOf('const openProductionDrawerForItem'),
    phase2Src.indexOf('const closeProductionDrawer')
  );
  assert.doesNotMatch(
    openDrawerSlice,
    /force:\s*true/,
    'Mở drawer bài viết không được ép force: true để vượt cooldown đối soát Drive'
  );

  assert.doesNotMatch(
    phonicSrc,
    /fetchWithFirebaseAuth\('\/api\/media\/tts'[\s\S]{0,400}parsed\.isTransient/,
    'PhonicStudioPanel không được tự retry /api/media/tts khi gặp lỗi transient/timeout'
  );

  assert.match(
    appSrc,
    /lastSearchSyncPayloadRef/,
    'App.tsx phải debounce & khử trùng lặp payload trước khi POST /api/search/sync'
  );
  assert.match(
    appSrc,
    /\[activeChannel\?\.id,\s*firebaseUser\?\.uid\]/,
    'Listener realtime trong App.tsx không được đăng ký lại khi activeChannel.platformId đổi'
  );
  assert.match(
    dataSrc,
    /export const MEDIA_READ_CACHE_TTL_MS = 3 \* 60 \* 1000/,
    'data/index.ts phải cache phiên 3 phút cho loadOutputDriveMediaAssets và loadChannelBudgetConfigDoc'
  );
});
