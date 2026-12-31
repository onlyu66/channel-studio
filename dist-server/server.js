import {
  createLazyExpressMiddleware,
  nginxSafeApiStatusMiddleware
} from "./chunk-VXDIUP6B.js";

// server.ts
import "dotenv/config";
import express from "express";
import path from "node:path";
import fs from "node:fs";
function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3e3;
  const isProd = process.env.NODE_ENV === "production";
  app.use("/api/media", express.json({ limit: "12mb" }));
  app.use(express.json({ limit: "2mb" }));
  app.get("/healthz", (_req, res) => {
    res.setHeader("X-Channel-Studio-Api", "1");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.status(200).json({
      status: "ok",
      service: "channel-studio",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  const lazyApiMiddleware = createLazyExpressMiddleware(async () => {
    const { createApiRouter, createDefaultTokenVerifier } = await import("./apiHandler-VBZ4NECZ.js");
    const googleVerifier = createDefaultTokenVerifier();
    const compositeVerifier = async (token) => {
      if (!isProd && token === "local_studio_session") {
        const defaultAllowedEmail = String(
          process.env.ADMIN_EMAIL || (process.env.ALLOWED_EMAILS || "").split(",")[0] || "ngoclinhthai8@gmail.com"
        ).toLowerCase().trim();
        return {
          uid: "local",
          email: defaultAllowedEmail,
          emailVerified: true
        };
      }
      try {
        return await googleVerifier(token);
      } catch (googleErr) {
        if (!isProd) {
          const { jwtVerify } = await import("jose");
          const secret = new TextEncoder().encode("e2e_test_secret_channel_studio_local_only");
          const { payload } = await jwtVerify(token, secret, {
            issuer: "channel-studio-local-e2e"
          });
          return {
            uid: String(payload.sub || "e2e_user"),
            email: String(payload.email || "").toLowerCase().trim(),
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
  app.use("/api", (_req, res, next) => {
    res.setHeader("X-Channel-Studio-Api", "1");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  app.use("/api", nginxSafeApiStatusMiddleware);
  app.get("/api/ready", async (_req, res) => {
    try {
      await lazyApiMiddleware.warmup();
      res.status(200).json({
        status: "ok",
        service: "channel-studio",
        apiReady: true,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (err) {
      res.status(500).json({
        status: "warming",
        service: "channel-studio",
        apiReady: false,
        error: err instanceof Error ? err.message : "API router warming up"
      });
    }
  });
  app.use("/api", lazyApiMiddleware);
  app.use("/api", (req, res) => {
    res.status(404).json({
      error: `Kh\xF4ng t\xECm th\u1EA5y \u0111i\u1EC3m cu\u1ED1i API: ${req.method} ${req.originalUrl}`
    });
  });
  app.use(
    "/api",
    (err, _req, res, _next) => {
      res.setHeader("X-Channel-Studio-Api", "1");
      res.setHeader("Cache-Control", "no-store");
      const status = typeof err.status === "number" ? err.status : typeof err.statusCode === "number" ? err.statusCode : err.type === "entity.too.large" ? 413 : 500;
      const message = status === 413 ? "D\u1EEF li\u1EC7u g\u1EEDi l\xEAn v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n dung l\u01B0\u1EE3ng m\xE1y ch\u1EE7." : err.message || "L\u1ED7i x\u1EED l\xFD y\xEAu c\u1EA7u tr\xEAn m\xE1y ch\u1EE7 API.";
      res.status(status).json({ error: message });
    }
  );
  let lazyViteMiddleware = null;
  if (!isProd) {
    lazyViteMiddleware = createLazyExpressMiddleware(async () => {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa"
      });
      return vite.middlewares;
    });
    app.use(lazyViteMiddleware);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.info(`Channel Studio server listening on http://0.0.0.0:${PORT}`);
    setImmediate(() => {
      void lazyApiMiddleware.warmup().catch((err) => {
        console.error("Background API router warmup failed:", err);
      });
      if (lazyViteMiddleware) {
        void lazyViteMiddleware.warmup().catch((err) => {
          console.error("Background Vite dev server warmup failed:", err);
        });
      }
    });
  });
}
try {
  startServer();
} catch (err) {
  console.error("Failed to start server:", err);
  process.exit(1);
}
