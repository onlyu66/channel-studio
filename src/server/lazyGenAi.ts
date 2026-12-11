import type { NextFunction, Request, RequestHandler, Response } from 'express';

type GenAiModule = typeof import('@google/genai');
type MsEdgeTtsModule = typeof import('msedge-tts');

let genAiModulePromise: Promise<GenAiModule> | null = null;
let msEdgeTtsModulePromise: Promise<MsEdgeTtsModule> | null = null;

/**
 * Single-flight lazy loader for `@google/genai`.
 * Keeps cold server boot fast by deferring SDK parsing until the first Gemini call.
 * Clears cached promise on failure so transient errors can recover on retry.
 */
export function loadGenAiSdk(): Promise<GenAiModule> {
  if (!genAiModulePromise) {
    genAiModulePromise = import('@google/genai').catch((err) => {
      genAiModulePromise = null;
      throw err;
    });
  }
  return genAiModulePromise;
}

/**
 * Single-flight lazy loader for `msedge-tts`.
 * Only loaded when `/api/media/tts-free` is actually invoked.
 */
export function loadMsEdgeTts(): Promise<MsEdgeTtsModule> {
  if (!msEdgeTtsModulePromise) {
    msEdgeTtsModulePromise = import('msedge-tts').catch((err) => {
      msEdgeTtsModulePromise = null;
      throw err;
    });
  }
  return msEdgeTtsModulePromise;
}

/**
 * Creates a single-flight lazy Express middleware/router proxy.
 * Concurrent requests arriving during first load await the same initialization promise;
 * subsequent requests dispatch synchronously with zero extra await overhead.
 * If initialization fails, the cached promise is cleared so the next request can retry.
 */
export function createLazyExpressMiddleware(
  loader: () => Promise<RequestHandler>
): RequestHandler & { warmup: () => Promise<RequestHandler>; isReady: () => boolean } {
  let resolvedHandler: RequestHandler | null = null;
  let loadingPromise: Promise<RequestHandler> | null = null;

  const ensureLoaded = (): Promise<RequestHandler> => {
    if (resolvedHandler) {
      return Promise.resolve(resolvedHandler);
    }
    if (!loadingPromise) {
      loadingPromise = loader()
        .then((handler) => {
          resolvedHandler = handler;
          return handler;
        })
        .catch((err) => {
          loadingPromise = null;
          throw err;
        });
    }
    return loadingPromise;
  };

  const middleware = ((req: Request, res: Response, next: NextFunction) => {
    if (resolvedHandler) {
      resolvedHandler(req, res, next);
      return;
    }
    void ensureLoaded()
      .then((handler) => {
        handler(req, res, next);
      })
      .catch(next);
  }) as RequestHandler & { warmup: () => Promise<RequestHandler>; isReady: () => boolean };

  middleware.warmup = ensureLoaded;
  middleware.isReady = () => resolvedHandler !== null;

  return middleware;
}

const NGINX_INTERCEPTED_GATEWAY_STATUSES = new Set([502, 503, 504]);

export function mapNginxSafeApiStatus(statusCode: number): number {
  return NGINX_INTERCEPTED_GATEWAY_STATUSES.has(statusCode) ? 500 : statusCode;
}

/**
 * Bảo vệ mọi phản hồi JSON trên `/api/*` trước cấu hình `proxy_intercept_errors on; error_page 502 503 504 = /warmup.html;`
 * của nginx trong môi trường AI Studio / Cloud Run preview.
 * Khi Express trả về 502/503/504 (ví dụ Gemini API quá tải 503 High Demand hoặc timeout),
 * nếu gửi nguyên mã 502/503/504 qua nginx thì nginx sẽ xóa sạch JSON lỗi thật + header `X-Channel-Studio-Api`
 * và thay bằng trang HTML `HTTP 200 · Starting Server...`.
 * Middleware này ánh xạ 502/503/504 -> 500 kèm header `X-Original-Status` để giữ nguyên vẹn 100% JSON lỗi thật.
 */
export function nginxSafeApiStatusMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = ((statusCode: number, ...args: unknown[]) => {
    const effectiveCode = typeof statusCode === 'number' ? statusCode : res.statusCode;
    if (NGINX_INTERCEPTED_GATEWAY_STATUSES.has(effectiveCode)) {
      if (!res.headersSent) {
        res.setHeader('X-Original-Status', String(effectiveCode));
      }
      res.statusCode = 500;
      return (originalWriteHead as (...a: unknown[]) => Response)(500, ...args);
    }
    return (originalWriteHead as (...a: unknown[]) => Response)(statusCode, ...args);
  }) as typeof res.writeHead;
  next();
}
