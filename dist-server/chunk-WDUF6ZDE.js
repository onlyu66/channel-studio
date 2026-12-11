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

export {
  loadGenAiSdk,
  loadMsEdgeTts,
  createLazyExpressMiddleware
};
