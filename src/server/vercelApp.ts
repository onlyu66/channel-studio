import express from 'express';
import {
  createLazyExpressMiddleware,
  nginxSafeApiStatusMiddleware
} from './lazyGenAi';

const app = express();

// Body parser limits kept safe for Vercel Hobby serverless payload bounds (~4.5 MB platform cap).
app.use('/api/media', express.json({ limit: '4mb' }));
app.use(express.json({ limit: '2mb' }));

app.get('/healthz', (_req, res) => {
  res.setHeader('X-Channel-Studio-Api', '1');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).json({
    status: 'ok',
    service: 'channel-studio',
    runtime: 'vercel',
    timestamp: new Date().toISOString()
  });
});

// Strict production API router: real Firebase ID token verification only (no local/e2e bypasses)
// and in-memory usage tracking (no local disk writes on serverless).
const lazyApiMiddleware = createLazyExpressMiddleware(async () => {
  const { createApiRouter, createDefaultTokenVerifier } = await import('./apiHandler');
  const { router: apiRouter } = createApiRouter({
    tokenVerifier: createDefaultTokenVerifier(),
    persistUsageToDisk: false
  });
  return apiRouter;
});

app.use('/api', (_req, res, next) => {
  res.setHeader('X-Channel-Studio-Api', '1');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use('/api', nginxSafeApiStatusMiddleware);

app.get('/api/ready', async (_req, res) => {
  try {
    await lazyApiMiddleware.warmup();
    res.status(200).json({
      status: 'ok',
      service: 'channel-studio',
      apiReady: true,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({
      status: 'warming',
      service: 'channel-studio',
      apiReady: false,
      error: err instanceof Error ? err.message : 'API router warming up'
    });
  }
});

app.use('/api', lazyApiMiddleware);

app.use('/api', (req, res) => {
  res.status(404).json({
    error: `Không tìm thấy điểm cuối API: ${req.method} ${req.originalUrl}`
  });
});

app.use(
  '/api',
  (
    err: Error & { status?: number; statusCode?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    res.setHeader('X-Channel-Studio-Api', '1');
    res.setHeader('Cache-Control', 'no-store');
    const status =
      typeof err.status === 'number'
        ? err.status
        : typeof err.statusCode === 'number'
          ? err.statusCode
          : err.type === 'entity.too.large'
            ? 413
            : 500;
    const message =
      status === 413
        ? 'Dữ liệu gửi lên vượt quá giới hạn dung lượng máy chủ.'
        : err.message || 'Lỗi xử lý yêu cầu trên máy chủ API.';
    res.status(status).json({ error: message });
  }
);

export default app;
