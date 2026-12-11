import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import { createLazyExpressMiddleware, nginxSafeApiStatusMiddleware } from './lazyGenAi';
import { createApiRouter } from './apiHandler';

function startTempApp(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function stopTempApp(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

test('L1: Static import guard — server.ts, apiHandler.ts, mediaHandler.ts, vite.config.ts have zero heavy eager imports', () => {
  const root = process.cwd();
  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf-8');
  const apiSrc = fs.readFileSync(path.join(root, 'src/server/apiHandler.ts'), 'utf-8');
  const mediaSrc = fs.readFileSync(path.join(root, 'src/server/mediaHandler.ts'), 'utf-8');
  const viteCfgSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf-8');

  // server.ts must NOT statically import vite, jose, or apiHandler at top-level
  assert.doesNotMatch(serverSrc, /^import\s+(?!type\b).*from\s+['"]vite['"]/m);
  assert.doesNotMatch(serverSrc, /^import\s+(?!type\b).*from\s+['"]jose['"]/m);
  assert.doesNotMatch(serverSrc, /^import\s+(?!type\b).*from\s+['"]\.\/src\/server\/apiHandler['"]/m);

  // apiHandler.ts must NOT statically import @google/genai runtime, jose, or mediaHandler
  assert.doesNotMatch(apiSrc, /^import\s+(?!type\b).*from\s+['"]@google\/genai['"]/m);
  assert.doesNotMatch(apiSrc, /^import\s+(?!type\b).*from\s+['"]jose['"]/m);
  assert.doesNotMatch(apiSrc, /^import\s+(?!type\b).*from\s+['"]\.\/mediaHandler['"]/m);

  // mediaHandler.ts must NOT statically import @google/genai runtime or msedge-tts
  assert.doesNotMatch(mediaSrc, /^import\s+(?!type\b).*from\s+['"]@google\/genai['"]/m);
  assert.doesNotMatch(mediaSrc, /^import\s+(?!type\b).*from\s+['"]msedge-tts['"]/m);

  // vite.config.ts must use import.meta.dirname so Vite 8 native config loader is enabled
  assert.match(viteCfgSrc, /import\.meta\.dirname/);
  assert.doesNotMatch(viteCfgSrc, /\b__dirname\b/);
});

test('L2: createLazyExpressMiddleware enforces single-flight loading across concurrent requests and serves subsequent requests synchronously', async () => {
  let loaderCalls = 0;

  const lazyMiddleware = createLazyExpressMiddleware(async () => {
    loaderCalls += 1;
    await new Promise((r) => setTimeout(r, 40));
    const sub = express.Router();
    sub.get('/ping', (_req, res) => {
      res.status(200).json({ ok: true, loaderCalls });
    });
    return sub;
  });

  assert.equal(lazyMiddleware.isReady(), false);

  const app = express();
  app.use('/test', lazyMiddleware);

  const { server, baseUrl } = await startTempApp(app);
  try {
    // Fire 5 concurrent requests while module is still loading
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/test/ping`).then(async (r) => ({
          status: r.status,
          body: (await r.json()) as { ok: boolean; loaderCalls: number }
        }))
      )
    );

    assert.equal(loaderCalls, 1, 'Loader must only be invoked once for concurrent requests');
    assert.equal(lazyMiddleware.isReady(), true);
    for (const r of results) {
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.loaderCalls, 1);
    }

    // Subsequent call after ready should reuse cached router without calling loader again
    const followUp = await fetch(`${baseUrl}/test/ping`);
    assert.equal(followUp.status, 200);
    assert.equal(loaderCalls, 1);
  } finally {
    await stopTempApp(server);
  }
});

test('L3: createLazyExpressMiddleware resets failed promise so a transient boot error recovers on next request', async () => {
  let attempts = 0;

  const lazyMiddleware = createLazyExpressMiddleware(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error('transient_init_failure');
    }
    const sub = express.Router();
    sub.get('/ok', (_req, res) => res.status(200).json({ recovered: true, attempts }));
    return sub;
  });

  const app = express();
  app.use('/recover', lazyMiddleware);
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: err.message });
  });

  const { server, baseUrl } = await startTempApp(app);
  try {
    const first = await fetch(`${baseUrl}/recover/ok`);
    assert.equal(first.status, 500);
    assert.equal(lazyMiddleware.isReady(), false);

    const second = await fetch(`${baseUrl}/recover/ok`);
    assert.equal(second.status, 200);
    const body = (await second.json()) as { recovered: boolean; attempts: number };
    assert.equal(body.recovered, true);
    assert.equal(body.attempts, 2);
    assert.equal(lazyMiddleware.isReady(), true);
  } finally {
    await stopTempApp(server);
  }
});

test('L4: apiHandler mounts /media/* and /testing/* lazily and handles concurrent /api/media/budget requests cleanly', async () => {
  const { router } = createApiRouter({
    tokenVerifier: async () => ({
      uid: 'u_lazy',
      email: 'ngoclinhthai8@gmail.com',
      emailVerified: true
    }),
    persistUsageToDisk: false
  });

  const app = express();
  app.use(express.json());
  app.use('/api', router);

  const { server, baseUrl } = await startTempApp(app);
  try {
    // Non-media route works immediately
    const statusRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Authorization: 'Bearer fake_token' }
    });
    assert.equal(statusRes.status, 200);

    // Concurrent media routes trigger lazy mediaHandler load cleanly
    const [b1, b2] = await Promise.all([
      fetch(`${baseUrl}/api/media/budget/ch_lazy_test`, {
        headers: { Authorization: 'Bearer fake_token' }
      }),
      fetch(`${baseUrl}/api/media/budget/ch_lazy_test`, {
        headers: { Authorization: 'Bearer fake_token' }
      })
    ]);

    assert.equal(b1.status, 200);
    assert.equal(b2.status, 200);
    const json1 = (await b1.json()) as { modesCatalog?: unknown; jobs?: unknown[] };
    assert.ok(json1.modesCatalog, 'Expected modesCatalog from lazy mediaHandler');
    assert.ok(Array.isArray(json1.jobs), 'Expected jobs array from lazy mediaHandler');
  } finally {
    await stopTempApp(server);
  }
});

test('L5: nginxSafeApiStatusMiddleware maps 502/503/504 to 500 + X-Original-Status so nginx never replaces API JSON errors with warmup.html', async () => {
  const app = express();
  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Channel-Studio-Api', '1');
    next();
  });
  app.use('/api', nginxSafeApiStatusMiddleware);

  app.get('/api/e502', (_req, res) => res.status(502).json({ error: 'Upstream 502', errorType: 'API_ERROR' }));
  app.get('/api/e503', (_req, res) => res.status(503).json({ error: 'Model 503 High Demand', errorType: 'MODEL_OVERLOADED' }));
  app.get('/api/e504', (_req, res) => res.status(504).json({ error: 'Timeout 504', errorType: 'TIMEOUT' }));
  app.get('/api/e429', (_req, res) => res.status(429).json({ error: 'Quota 429', errorType: 'QUOTA_EXCEEDED' }));
  app.get('/api/ok', (_req, res) => res.status(200).json({ ok: true }));

  const { server, baseUrl } = await startTempApp(app);
  try {
    for (const code of [502, 503, 504]) {
      const res = await fetch(`${baseUrl}/api/e${code}`);
      assert.equal(res.status, 500, `Expected ${code} to be mapped to 500`);
      assert.equal(res.headers.get('x-original-status'), String(code));
      assert.equal(res.headers.get('x-channel-studio-api'), '1');
      const body = (await res.json()) as { error?: string; errorType?: string };
      assert.ok(body.error?.includes(String(code)));
    }

    const r429 = await fetch(`${baseUrl}/api/e429`);
    assert.equal(r429.status, 429);
    assert.equal(r429.headers.get('x-original-status'), null);

    const rOk = await fetch(`${baseUrl}/api/ok`);
    assert.equal(rOk.status, 200);
  } finally {
    await stopTempApp(server);
  }
});
