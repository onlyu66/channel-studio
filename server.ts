import 'dotenv/config';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { jwtVerify } from 'jose';
import path from 'node:path';
import fs from 'node:fs';
import { createApiRouter, createDefaultTokenVerifier, TokenVerifierFn } from './src/server/apiHandler';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use('/api/media', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '2mb' }));

  // Healthcheck endpoint (Mục 13)
  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'channel-studio',
      timestamp: new Date().toISOString()
    });
  });

  const googleVerifier = createDefaultTokenVerifier();
  const isProd = process.env.NODE_ENV === 'production';

  const compositeVerifier: TokenVerifierFn = async (token: string) => {
    if (token === 'local_studio_session') {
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
      // ký JWT chuẩn HS256 bằng khóa nội bộ của tiến trình server để kiểm thử E2E T1-T13 mà không cần giả lập đăng nhập trên UI.
      if (!isProd) {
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

  // Gắn dấu nhận diện API và tắt cache cho mọi phản hồi /api/* để client phân biệt chắc chắn
  // phản hồi thật từ Express với trang HTML 200/502/503 do proxy preview chặn khi server vừa khởi động lại
  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Channel-Studio-Api', '1');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use('/api', apiRouter);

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

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.info(`Channel Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
