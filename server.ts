import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import {
  createLazyExpressMiddleware,
  nginxSafeApiStatusMiddleware
} from './src/server/lazyGenAi';

function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use('/api/media', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '2mb' }));

  // Healthcheck endpoint — phản hồi ngay lập tức (<300ms sau khi tiến trình mở cổng) với header nhận diện API
  app.get('/healthz', (_req, res) => {
    res.setHeader('X-Channel-Studio-Api', '1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).json({
      status: 'ok',
      service: 'channel-studio',
      timestamp: new Date().toISOString()
    });
  });

  // Nạp lười API router theo cơ chế single-flight: không chặn việc mở cổng 3000 & /healthz,
  // đồng thời warm-up ngay sau khi cổng mở để request /api/* đầu tiên không bị trễ.
  const lazyApiMiddleware = createLazyExpressMiddleware(async () => {
    const { createApiRouter, createDefaultTokenVerifier } = await import('./src/server/apiHandler');
    const googleVerifier = createDefaultTokenVerifier();

    const compositeVerifier = async (token: string) => {
      if (!isProd && token === 'local_studio_session') {
        const defaultAllowedEmail = String(
          process.env.ADMIN_EMAIL ||
            (process.env.ALLOWED_EMAILS || '').split(',')[0] ||
            'ngoclinhthai8@gmail.com'
        )
          .toLowerCase()
          .trim();
        return {
          uid: 'local',
          email: defaultAllowedEmail,
          emailVerified: true
        };
      }

      try {
        return await googleVerifier(token);
      } catch (googleErr) {
        // Trong môi trường phát triển cục bộ, cho phép trình chạy kiểm thử tự động (Playwright/Node test)
        // ký JWT chuẩn HS256 bằng khóa nội bộ của tiến trình server để kiểm thử E2E mà không cần giả lập đăng nhập UI.
        if (!isProd) {
          const { jwtVerify } = await import('jose');
          const secret = new TextEncoder().encode('e2e_test_secret_channel_studio_local_only');
          const { payload } = await jwtVerify(token, secret, {
            issuer: 'channel-studio-local-e2e'
          });
          return {
            uid: String(payload.sub || 'e2e_user'),
            email: String(payload.email || '').toLowerCase().trim(),
            emailVerified: Boolean(payload.email_verified)
          };
        }
        throw googleErr;
      }
    };

    const { router: apiRouter } = createApiRouter({
      tokenVerifier: compositeVerifier,
      persistUsageToDisk: true
    });
    return apiRouter;
  });

  // Gắn dấu nhận diện API, tắt cache và bảo vệ mã lỗi 502/503/504 khỏi bị nginx thay bằng /warmup.html (Starting Server...)
  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Channel-Studio-Api', '1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use('/api', nginxSafeApiStatusMiddleware);

  // Endpoint kiểm tra sẵn sàng dành cho trình duyệt (đi qua Google Frontend & Cloud Run proxy;
  // lưu ý: Google Frontend chặn /healthz ở tầng edge bằng 404 nên trình duyệt PHẢI dùng /api/ready)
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

  // Đảm bảo mọi đường dẫn /api/* không khớp hoặc gặp lỗi middleware luôn trả về JSON chuẩn (không bao giờ rơi xuống HTML)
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

  let lazyViteMiddleware: ReturnType<typeof createLazyExpressMiddleware> | null = null;

  if (!isProd) {
    // Chỉ nạp Vite động trong dev/preview — không bao giờ nạp Vite ở production
    lazyViteMiddleware = createLazyExpressMiddleware(async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa'
      });
      return vite.middlewares;
    });
    app.use(lazyViteMiddleware);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  // Mở cổng 3000 TRƯỚC để /healthz và Cloud Run readiness probe phản hồi tức thì,
  // sau đó làm ấm ngầm API router (và Vite trong dev) song song ở background.
  app.listen(PORT, '0.0.0.0', () => {
    console.info(`Channel Studio server listening on http://0.0.0.0:${PORT}`);
    setImmediate(() => {
      void lazyApiMiddleware.warmup().catch((err) => {
        console.error('Background API router warmup failed:', err);
      });
      if (lazyViteMiddleware) {
        void lazyViteMiddleware.warmup().catch((err) => {
          console.error('Background Vite dev server warmup failed:', err);
        });
      }
    });
  });
}

try {
  startServer();
} catch (err) {
  console.error('Failed to start server:', err);
  process.exit(1);
}
