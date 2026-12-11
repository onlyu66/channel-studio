// src/server/lazyGenAi.ts
var genAiModulePromise = null;
var msEdgeTtsModulePromise = null;
function loadGenAiSdk() {
  if (!genAiModulePromise) {
    genAiModulePromise = import("@google/genai").catch((err) => {
      genAiModulePromise = null;
      throw err;
    });
  }
  return genAiModulePromise;
}
function loadMsEdgeTts() {
  if (!msEdgeTtsModulePromise) {
    msEdgeTtsModulePromise = import("msedge-tts").catch((err) => {
      msEdgeTtsModulePromise = null;
      throw err;
    });
  }
  return msEdgeTtsModulePromise;
}
function createLazyExpressMiddleware(loader) {
  let resolvedHandler = null;
  let loadingPromise = null;
  const ensureLoaded = () => {
    if (resolvedHandler) {
      return Promise.resolve(resolvedHandler);
    }
    if (!loadingPromise) {
      loadingPromise = loader().then((handler) => {
        resolvedHandler = handler;
        return handler;
      }).catch((err) => {
        loadingPromise = null;
        throw err;
      });
    }
    return loadingPromise;
  };
  const middleware = ((req, res, next) => {
    if (resolvedHandler) {
      resolvedHandler(req, res, next);
      return;
    }
    void ensureLoaded().then((handler) => {
      handler(req, res, next);
    }).catch(next);
  });
  middleware.warmup = ensureLoaded;
  middleware.isReady = () => resolvedHandler !== null;
  return middleware;
}
var NGINX_INTERCEPTED_GATEWAY_STATUSES = /* @__PURE__ */ new Set([502, 503, 504]);
function nginxSafeApiStatusMiddleware(_req, res, next) {
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = ((statusCode, ...args) => {
    const effectiveCode = typeof statusCode === "number" ? statusCode : res.statusCode;
    if (NGINX_INTERCEPTED_GATEWAY_STATUSES.has(effectiveCode)) {
      if (!res.headersSent) {
        res.setHeader("X-Original-Status", String(effectiveCode));
      }
      res.statusCode = 500;
      return originalWriteHead(500, ...args);
    }
    return originalWriteHead(statusCode, ...args);
  });
  next();
}

export {
  loadGenAiSdk,
  loadMsEdgeTts,
  createLazyExpressMiddleware,
  nginxSafeApiStatusMiddleware
};
