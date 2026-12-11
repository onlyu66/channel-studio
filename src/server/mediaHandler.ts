import { Router, Request, Response, NextFunction } from 'express';
import type { GoogleGenAI } from '@google/genai';
import { loadGenAiSdk, loadMsEdgeTts } from './lazyGenAi';
import {
  getConfiguredImageModel,
  getConfiguredMusicModel,
  getConfiguredTtsModel,
  hasExplicitTtsModelConfig,
  MODEL_TTS_LITE,
  MODEL_TTS_PRO,
  MODEL_VIDEO_OMNI
} from '../config/models.config';
import { estimateMediaCallCostUsd } from '../config/pricing.config';
import { PRODUCTION_MODES_CONFIG, ProductionModeId } from '../config/productionModes.config';
import { MediaGenerationJob } from '../types/domain';
import {
  chunkTextForTts,
  ensureNoTextPromptSuffix,
  sanitizeScriptForTts
} from '../utils/contextBuilder';
import {
  formatGeminiQuotaErrorMessage,
  isQuota429Error,
  parseGeminiQuotaErrorDetails
} from '../utils/geminiQuotaError';
import {
  getPixelDimensions,
  type CleanFrameImageSize,
  type SupportedAspectRatio
} from '../utils/cleanFrameStoryboard';
import {
  cleanReferenceLabelEn,
  compactPromptForAiHorde
} from '../utils/imagePromptQuality';
import {
  normalizeVisionAuditResponse,
  validateContinuityAuditPayload
} from '../utils/sceneConsistencyEngine';
import {
  planEdgeTtsSegments,
  PhonicVoicePreset,
  validateTtsRequest
} from '../utils/phonicStudioEngine';
import { computeCharacterVoiceSeed } from '../utils/phonicDialogueStudio';
import {
  buildWavHeader,
  concatenateGeminiWavBuffers,
  measureWavDurationFromBytes
} from '../utils/manifestAndSrtBuilder';
import {
  looksLikeHtmlBuffer,
  readResponseJsonSafe
} from '../utils/safeHttpJson';
import {
  getChannelBudgetSummaryServer,
  getMediaJobServer,
  listChannelMediaJobsServer,
  releaseBudgetTransactional,
  reserveBudgetTransactional,
  saveChannelBudgetConfigServer,
  saveMediaJobServer,
  settleBudgetTransactional
} from './budgetLedger';
import { evaluateModeGateServer } from './modeGate';

interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email: string;
  };
}

const AI_HORDE_API = 'https://aihorde.net/api/v2';
const FREE_HORDE_MODEL_ID = 'ai-horde-community';
const VALID_IMAGE_SIZES = new Set<CleanFrameImageSize>(['1K', '2K', '4K']);
const VALID_ASPECT_RATIOS = new Set<SupportedAspectRatio>(['1:1', '3:4', '4:3', '9:16', '16:9']);

async function getGenAiClient(apiVersion?: 'v1alpha' | 'v1beta'): Promise<GoogleGenAI> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
    (err as Error & { code?: string }).code = 'MISSING_API_KEY';
    throw err;
  }
  const { GoogleGenAI: GoogleGenAICtor } = await loadGenAiSdk();
  return new GoogleGenAICtor({
    apiKey,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function extractCleanGeminiRpcMessage(rawMessage: string): string {
  try {
    const jsonStart = rawMessage.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string };
      };
      if (parsed?.error?.message) {
        return parsed.error.message;
      }
    }
  } catch {
    // fallback to raw message
  }
  return rawMessage;
}

export function shouldRetryGeminiTtsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (isQuota429Error(err)) {
    const parsedQuota = parseGeminiQuotaErrorDetails(err);
    if (parsedQuota.isZeroLimit || parsedQuota.isDailyLimit) {
      return false;
    }
    return true;
  }
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    lower.includes('unavailable') ||
    lower.includes('timeout')
  );
}

async function generateTtsWithRetry<T>(
  fn: (ai: GoogleGenAI) => Promise<T>,
  maxRetries = 2
): Promise<T> {
  // Dùng v1alpha như Phonic Studio độc lập, tự động dự phòng sang v1beta nếu API từ chối apiVersion
  let activeVersion: 'v1alpha' | 'v1beta' = 'v1alpha';
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const ai = await getGenAiClient(activeVersion);
      return await fn(ai);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      if (
        activeVersion === 'v1alpha' &&
        (lower.includes('404') || lower.includes('not_found') || lower.includes('unknown name'))
      ) {
        activeVersion = 'v1beta';
        continue;
      }
      if (!shouldRetryGeminiTtsError(err) || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function isUnsupportedConfigFieldError(err: unknown, fieldName: 'temperature' | 'seed'): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const isBadRequest =
    msg.includes('400') ||
    msg.includes('invalid_argument') ||
    msg.includes('unknown name') ||
    msg.includes('not supported') ||
    msg.includes('unsupported');
  if (!isBadRequest) return false;
  return msg.includes(fieldName) || msg.includes('generation_config') || msg.includes('generationconfig');
}

const unsupportedTtsDeterminismByModel = new Map<
  string,
  { temperatureUnsupported?: boolean; seedUnsupported?: boolean }
>();

async function callGeminiTtsDeterministic<T>(
  buildCall: (ai: GoogleGenAI, determinism: { seed?: number; temperature?: number }) => Promise<T>,
  seed: number,
  temperature = 0.1,
  modelName?: string
): Promise<{ response: T; appliedSeed: boolean; appliedTemperature: boolean }> {
  const cacheKey = (modelName || '').trim().toLowerCase();
  const cachedFlags = cacheKey ? unsupportedTtsDeterminismByModel.get(cacheKey) : undefined;
  const initialDet: { seed?: number; temperature?: number } = {
    ...(cachedFlags?.seedUnsupported ? {} : { seed }),
    ...(cachedFlags?.temperatureUnsupported ? {} : { temperature })
  };

  try {
    const response = await generateTtsWithRetry((ai) => buildCall(ai, initialDet));
    return {
      response,
      appliedSeed: typeof initialDet.seed === 'number',
      appliedTemperature: typeof initialDet.temperature === 'number'
    };
  } catch (err) {
    if (typeof initialDet.temperature === 'number' && isUnsupportedConfigFieldError(err, 'temperature')) {
      if (cacheKey) {
        unsupportedTtsDeterminismByModel.set(cacheKey, {
          ...cachedFlags,
          temperatureUnsupported: true
        });
      }
      const noTempDet = typeof initialDet.seed === 'number' ? { seed: initialDet.seed } : {};
      try {
        const response = await generateTtsWithRetry((ai) => buildCall(ai, noTempDet));
        return {
          response,
          appliedSeed: typeof noTempDet.seed === 'number',
          appliedTemperature: false
        };
      } catch (seedErr) {
        if (typeof noTempDet.seed === 'number' && isUnsupportedConfigFieldError(seedErr, 'seed')) {
          if (cacheKey) {
            unsupportedTtsDeterminismByModel.set(cacheKey, {
              temperatureUnsupported: true,
              seedUnsupported: true
            });
          }
          const response = await generateTtsWithRetry((ai) => buildCall(ai, {}));
          return { response, appliedSeed: false, appliedTemperature: false };
        }
        throw seedErr;
      }
    }
    if (typeof initialDet.seed === 'number' && isUnsupportedConfigFieldError(err, 'seed')) {
      if (cacheKey) {
        unsupportedTtsDeterminismByModel.set(cacheKey, {
          ...cachedFlags,
          seedUnsupported: true
        });
      }
      const response = await generateTtsWithRetry((ai) => buildCall(ai, {}));
      return { response, appliedSeed: false, appliedTemperature: false };
    }
    throw err;
  }
}

function chunkPhonicScriptPreservingCues(rawText: string, maxChars = 1600): string[] {
  const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];
  const sentences = cleaned
    .split(/(?<=[.!?;…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function submitAiHordeImageJob(
  prompt: string,
  aspectRatio: SupportedAspectRatio,
  imageSize: CleanFrameImageSize
): Promise<{ jobId: string }> {
  const { width, height } = getPixelDimensions(aspectRatio, imageSize);
  const positive = compactPromptForAiHorde(prompt, 560);
  const fullPrompt = `${positive} ### text, words, letters, watermark, logo, signature, caption, typography, ui overlay, nsfw, nude`;

  let lastError = 'Không thể gửi yêu cầu tạo ảnh miễn phí tới AI Horde.';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const upstream = await fetch(`${AI_HORDE_API}/generate/async`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: '0000000000',
          'Client-Agent': 'ChannelStudio-CleanFrame:1.0:aistudio-build'
        },
        body: JSON.stringify({
          prompt: fullPrompt,
          params: {
            width,
            height,
            steps: 22,
            cfg_scale: 7,
            n: 1
          },
          nsfw: false,
          censor_nsfw: true,
          models: ['epiCRealism', 'Deliberate', 'DreamShaper', 'Realistic Vision'],
          r2: true
        }),
        signal: AbortSignal.timeout(15_000)
      });

      const parsed = await readResponseJsonSafe<{ id?: string; message?: string }>(
        upstream,
        'AI Horde'
      );
      if (!parsed.ok) {
        lastError = parsed.error;
        if ((parsed.isTransient || parsed.isHtml) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw new Error(parsed.error);
      }

      if (!upstream.ok || !parsed.data.id) {
        const msg =
          parsed.data.message ||
          `Dịch vụ miễn phí AI Horde trả về lỗi HTTP ${upstream.status}. Hãy thử lại hoặc dùng nút Sao chép Prompt.`;
        lastError = msg;
        if ((upstream.status === 429 || upstream.status >= 500) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw new Error(msg);
      }

      return { jobId: parsed.data.id };
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      if (attempt < 2 && /timeout|abort|fetch failed|quá tải|HTML|429|502|503|504/i.test(lastError)) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}

export function attachMediaAndBudgetRoutes(params: {
  router: Router;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
}): void {
  const { router, requireAuth } = params;

  // 1. Lấy cấu hình chế độ sản xuất & sổ ngân sách của kênh
  router.get('/media/budget/:channelId', requireAuth, async (req: Request, res: Response) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.user?.uid || '';
      const channelId = String(req.params.channelId || '').trim();
      if (!channelId) {
        res.status(400).json({ error: 'Thiếu channelId.' });
        return;
      }
      const summary = await getChannelBudgetSummaryServer(uid, channelId);
      const jobs = await listChannelMediaJobsServer(
        uid,
        channelId,
        typeof req.query.itemId === 'string' ? req.query.itemId : undefined
      );
      res.status(200).json({
        ...summary,
        modesCatalog: PRODUCTION_MODES_CONFIG,
        jobs
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi đọc thông tin ngân sách kênh.'
      });
    }
  });

  // 2. Cập nhật Chế độ Sản xuất (`productionMode`) và hạn mức ngân sách của kênh
  router.post('/media/budget/:channelId', requireAuth, async (req: Request, res: Response) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.user?.uid || '';
      const channelId = String(req.params.channelId || '').trim();
      const body = (req.body || {}) as Record<string, unknown>;

      const rawMode = String(body.productionMode || '').trim() as ProductionModeId;
      const validMode =
        rawMode && PRODUCTION_MODES_CONFIG[rawMode] ? rawMode : undefined;

      const updatedConfig = await saveChannelBudgetConfigServer(uid, channelId, {
        ...(validMode ? { productionMode: validMode } : {}),
        ...(body.allowHighRes !== undefined ? { allowHighRes: Boolean(body.allowHighRes) } : {}),
        ...(body.allowPremiumTts !== undefined
          ? { allowPremiumTts: Boolean(body.allowPremiumTts) }
          : {}),
        ...(typeof body.monthlyBudgetCapUsd === 'number'
          ? { monthlyBudgetCapUsd: body.monthlyBudgetCapUsd }
          : {}),
        ...(typeof body.singleVideoCapUsd === 'number'
          ? { singleVideoCapUsd: body.singleVideoCapUsd }
          : {}),
        ...(typeof body.dailyBudgetCapUsd === 'number'
          ? { dailyBudgetCapUsd: body.dailyBudgetCapUsd }
          : {})
      });

      const summary = await getChannelBudgetSummaryServer(uid, channelId);
      res.status(200).json({
        ...summary,
        config: updatedConfig
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Không thể lưu cấu hình chế độ sản xuất.'
      });
    }
  });

  // 3. Tạo Ảnh nền không chữ qua Gemini API (`gemini-nano-banana-2.1`) hoặc AI Horde miễn phí ($0)
  router.post('/media/image', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const slotKey = String(body.slotKey || 'cover_image').trim();
    const sceneNumber = typeof body.sceneNumber === 'number' ? body.sceneNumber : null;
    const rawRatio = String(body.aspectRatio || '9:16').trim();
    const normalizedRatio: SupportedAspectRatio =
      rawRatio === '4:5'
        ? '3:4'
        : VALID_ASPECT_RATIOS.has(rawRatio as SupportedAspectRatio)
          ? (rawRatio as SupportedAspectRatio)
          : '9:16';
    const rawSize = String(body.imageSize || '1K').trim().toUpperCase() as CleanFrameImageSize;
    const imageSize: CleanFrameImageSize = VALID_IMAGE_SIZES.has(rawSize) ? rawSize : '1K';
    const provider = body.provider === 'free-horde' ? 'free-horde' : 'gemini';
    const rawPrompt = String(body.promptEn || body.prompt || '').trim();

    if (!channelId || !rawPrompt) {
      res.status(400).json({ error: 'Thiếu channelId hoặc promptEn.' });
      return;
    }

    // Luồng AI Horde miễn phí ($0 API) tích hợp từ CleanFrame Studio — không tốn ngân sách & không bị khóa ở chế độ Zero-Cost
    if (provider === 'free-horde') {
      try {
        const cleanPrompt = ensureNoTextPromptSuffix(rawPrompt);
        const { jobId } = await submitAiHordeImageJob(cleanPrompt, normalizedRatio, imageSize);
        res.status(202).json({
          pending: true,
          jobId,
          slotKey,
          sceneNumber,
          provider: 'free-horde',
          modelUsed: FREE_HORDE_MODEL_ID,
          imageSize,
          aspectRatio: normalizedRatio,
          estimatedCostUsd: 0
        });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Không thể gửi yêu cầu tạo ảnh miễn phí tới AI Horde.'
        });
      }
      return;
    }

    const gate = await evaluateModeGateServer({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: 'image',
      sceneNumber
    });

    if (!gate.allowed) {
      res.status(gate.httpStatus).json({
        error: gate.reasonVi,
        errorCode: gate.errorCode,
        productionMode: gate.productionMode
      });
      return;
    }

    const requestedModelRaw =
      typeof body.model === 'string' ? body.model.trim().replace(/^models\//i, '') : '';
    if (
      requestedModelRaw &&
      (requestedModelRaw.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(requestedModelRaw))
    ) {
      res.status(400).json({ error: `Tên model tạo ảnh không hợp lệ: "${requestedModelRaw}".` });
      return;
    }
    const targetImageModel = requestedModelRaw || getConfiguredImageModel();

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'image',
      model: targetImageModel,
      imageTier: imageSize
    });

    const reservation = await reserveBudgetTransactional({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: 'image',
      estimatedUsd
    });

    if (!reservation.allowed) {
      res.status(402).json({
        error: reservation.reasonVi,
        exceededScope: reservation.exceededScope,
        channelLedger: reservation.channelLedger
      });
      return;
    }

    // Validate optional multimodal referenceImages (tối đa 4 ảnh: Neo 1A / Bối cảnh trống / Cảnh trước / Style / Nhân vật)
    const allowedMimeSet = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const rawRefs = Array.isArray(body.referenceImages) ? body.referenceImages : [];
    const validatedRefs: Array<{
      role: 'character_sheet' | 'scene_anchor' | 'location_plate' | 'style_ref' | 'prev_shot';
      label: string;
      mimeType: string;
      base64Data: string;
    }> = [];
    for (const item of rawRefs.slice(0, 4)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const mimeType = String(obj.mimeType || 'image/jpeg').trim().toLowerCase();
      const base64Data = String(obj.base64Data || '')
        .trim()
        .replace(/^data:[^;]+;base64,/i, '');
      const roleRaw = String(obj.role || 'character_sheet').trim();
      const role: 'character_sheet' | 'scene_anchor' | 'location_plate' | 'style_ref' | 'prev_shot' =
        roleRaw === 'scene_anchor' ||
        roleRaw === 'location_plate' ||
        roleRaw === 'style_ref' ||
        roleRaw === 'prev_shot'
          ? roleRaw
          : 'character_sheet';
      const label = String(obj.label || role).trim().slice(0, 160);
      if (!allowedMimeSet.has(mimeType)) {
        res.status(400).json({ error: `Định dạng ảnh tham chiếu không hỗ trợ: ${mimeType}.` });
        return;
      }
      if (!base64Data || base64Data.length > 4_000_000) {
        res.status(400).json({ error: 'Ảnh tham chiếu trống hoặc vượt giới hạn dung lượng (~3MB).' });
        return;
      }
      validatedRefs.push({ role, label, mimeType, base64Data });
    }

    try {
      const ai = await getGenAiClient();
      const cleanPrompt = ensureNoTextPromptSuffix(rawPrompt);
      const omitImageSize = /^gemini-2\.5-flash-image/i.test(targetImageModel);

      const multimodalContents:
        | string
        | { parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> } =
        validatedRefs.length > 0
          ? {
              parts: [
                ...validatedRefs.flatMap((ref, idx) => [
                  {
                    text:
                      ref.role === 'location_plate'
                        ? `[Reference Image ${idx + 1} — EMPTY LOCATION ESTABLISHING PLATE (${cleanReferenceLabelEn(ref.label)})]: Place the subject(s) INSIDE this exact empty room/location. Preserve walls, furniture placement, fixed props, window light, and architectural geometry identically.`
                        : ref.role === 'prev_shot'
                          ? `[Reference Image ${idx + 1} — PREVIOUS SHOT CONTINUITY FRAME (${cleanReferenceLabelEn(ref.label)})]: Continue seamlessly from this preceding frame, matching lighting direction, wardrobe state, held props, and color atmosphere.`
                          : ref.role === 'style_ref'
                            ? `[Reference Image ${idx + 1} — CHANNEL MASTER STYLE & COLOR ANCHOR (${cleanReferenceLabelEn(ref.label)})]: Match ONLY the lens aesthetic, lighting mood, color grading, and shadow contrast from this style anchor — do not copy its objects or people.`
                            : ref.role === 'scene_anchor'
                              ? `[Reference Image ${idx + 1} — SCENE MASTER ANCHOR (${cleanReferenceLabelEn(ref.label)})]: Preserve exact room geometry, background props, lighting direction, color palette, and wardrobe from this anchor frame.`
                              : `[Reference Image ${idx + 1} — CHARACTER REFERENCE SHEET (${cleanReferenceLabelEn(ref.label)})]: Preserve this exact person's facial identity, hair, age, skin tone, and outfit.`
                  },
                  {
                    inlineData: {
                      data: ref.base64Data,
                      mimeType: ref.mimeType
                    }
                  }
                ]),
                { text: cleanPrompt }
              ]
            }
          : cleanPrompt;

      const response = await ai.models.generateContent({
        model: targetImageModel,
        contents: multimodalContents,
        config: {
          imageConfig: omitImageSize
            ? { aspectRatio: normalizedRatio }
            : {
                aspectRatio: normalizedRatio,
                imageSize
              }
        }
      });

      let base64Image = '';
      let mimeType = 'image/png';
      const parts = response.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          base64Image = part.inlineData.data;
          mimeType = part.inlineData.mimeType || 'image/png';
          break;
        }
      }

      if (!base64Image) {
        throw new Error(`Mô hình ảnh "${targetImageModel}" không trả về dữ liệu ảnh (inlineData).`);
      }

      const ledger = await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'image',
        reservedUsd: reservation.reservedUsd,
        actualUsd: estimatedUsd
      });

      res.status(200).json({
        slotKey,
        sceneNumber,
        provider: 'gemini',
        modelUsed: targetImageModel,
        imageSize,
        aspectRatio: normalizedRatio,
        promptUsed: cleanPrompt,
        referenceCountUsed: validatedRefs.length,
        mimeType,
        dataUrl: `data:${mimeType};base64,${base64Image}`,
        estimatedCostUsd: estimatedUsd,
        channelLedger: ledger
      });
    } catch (err) {
      await releaseBudgetTransactional({
        ownerId: uid,
        channelId,
        reservedUsd: reservation.reservedUsd
      });
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          targetImageModel,
          err,
          'Bạn có thể đổi MODEL_IMAGE trong Cài đặt agent, chuyển sang AI Horde ($0) hoặc sao chép Prompt.'
        );
        res.status(429).json({
          modelUsed: targetImageModel,
          errorType: 'QUOTA_EXCEEDED',
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      res.status(502).json({
        modelUsed: targetImageModel,
        error: `Lỗi gọi model tạo ảnh "${targetImageModel}" (không tự chuyển model dự phòng): ${extractCleanGeminiRpcMessage(rawMsg)}. Bạn có thể đổi MODEL_IMAGE trong Cài đặt agent, chuyển sang AI Horde ($0) hoặc sao chép Prompt.`
      });
    }
  });

  // 3b. Poll trạng thái tạo ảnh miễn phí từ AI Horde (tích hợp từ CleanFrame Studio)
  router.get('/media/image/horde-status/:jobId', requireAuth, async (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    if (!jobId) {
      res.status(400).json({ error: 'Thiếu mã jobId AI Horde.' });
      return;
    }

    try {
      const statusRes = await fetch(
        `${AI_HORDE_API}/generate/status/${encodeURIComponent(jobId)}`,
        {
          headers: {
            'Client-Agent': 'ChannelStudio-CleanFrame:1.0:aistudio-build'
          },
          signal: AbortSignal.timeout(15_000)
        }
      );
      const parsed = await readResponseJsonSafe<{
        done?: boolean;
        faulted?: boolean;
        wait_time?: number;
        queue_position?: number;
        message?: string;
        generations?: Array<{ img?: string; censored?: boolean }>;
      }>(statusRes, 'AI Horde');

      if (!parsed.ok) {
        if (parsed.isTransient || parsed.isHtml) {
          // Cloudflare / AI Horde tạm thời trả về HTML 502/503/429 khi poll -> tiếp tục vòng poll thay vì làm đứt job
          res.status(200).json({
            done: false,
            transientRetry: true,
            queuePosition: 0,
            waitTime: 5
          });
          return;
        }
        res.status(502).json({ error: parsed.error });
        return;
      }

      const data = parsed.data;

      if (!statusRes.ok) {
        if (statusRes.status === 429 || statusRes.status >= 500) {
          res.status(200).json({
            done: false,
            transientRetry: true,
            queuePosition: 0,
            waitTime: 5
          });
          return;
        }
        res.status(502).json({
          error: data.message || `Kiểm tra trạng thái AI Horde thất bại (HTTP ${statusRes.status}).`
        });
        return;
      }

      if (data.faulted) {
        res.status(502).json({
          error: 'Máy chủ cộng đồng AI Horde gặp lỗi khi vẽ khung hình này. Hãy bấm Tạo lại.'
        });
        return;
      }

      if (!data.done) {
        res.status(200).json({
          done: false,
          queuePosition: data.queue_position ?? 0,
          waitTime: data.wait_time ?? 0
        });
        return;
      }

      const firstGen = data.generations?.[0];
      if (firstGen?.censored) {
        res.status(502).json({
          error: 'Bộ lọc tự động của worker AI Horde chặn nhầm khung hình này. Hãy bấm Tạo lại để chuyển worker khác.'
        });
        return;
      }

      const remoteImgUrl = firstGen?.img;
      if (!remoteImgUrl) {
        res.status(502).json({ error: 'Worker AI Horde hoàn tất nhưng không trả về tệp ảnh.' });
        return;
      }

      const imgRes = await fetch(remoteImgUrl, {
        signal: AbortSignal.timeout(20_000)
      });
      if (!imgRes.ok) {
        res.status(502).json({ error: `Không thể tải ảnh từ AI Horde (HTTP ${imgRes.status}).` });
        return;
      }

      const mimeType = imgRes.headers.get('content-type') || 'image/webp';
      const arrayBuf = await imgRes.arrayBuffer();
      const base64 = Buffer.from(arrayBuf).toString('base64');

      res.status(200).json({
        done: true,
        dataUrl: `data:${mimeType};base64,${base64}`,
        mimeType,
        modelUsed: FREE_HORDE_MODEL_ID,
        provider: 'free-horde',
        estimatedCostUsd: 0
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error ? err.message : 'Lỗi kiểm tra tiến độ tạo ảnh AI Horde.'
      });
    }
  });

  // 4a. Tạo Giọng đọc Tiếng Việt Miễn phí ($0 · Không cần API Key) qua Edge Neural TTS + Fallback (tích hợp từ Phonic Studio)
  router.post('/media/tts-free', requireAuth, async (req: Request, res: Response) => {
    const validated = validateTtsRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const plan = planEdgeTtsSegments(validated.data);
    if (plan.segments.length === 0) {
      res.status(400).json({ error: 'Không còn câu thoại hợp lệ sau khi lọc ký hiệu âm thanh.' });
      return;
    }

    const strictVoiceConsistency = validated.data.strictVoiceConsistency === true;

    const synthesizeEdgeSegment = async (
      edgeVoice: string,
      escapedXmlText: string,
      rate: string,
      pitch = '+0Hz'
    ): Promise<Buffer> => {
      let lastErr: unknown;
      const { MsEdgeTTS, OUTPUT_FORMAT } = await loadMsEdgeTts();
      for (let attempt = 0; attempt < 2; attempt++) {
        const tts = new MsEdgeTTS({ connectionTimeoutMs: 7000, synthesisTimeoutMs: 12000 });
        try {
          await tts.setMetadata(edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          const { audioStream } = tts.toStream(escapedXmlText, {
            pitch,
            rate,
            volume: '100'
          });
          const chunks: Buffer[] = [];
          for await (const chunk of audioStream) {
            chunks.push(Buffer.from(chunk));
          }
          const buf = Buffer.concat(chunks);
          if (buf.length === 0) {
            throw new Error('Edge Neural TTS trả về luồng âm thanh rỗng.');
          }
          return buf;
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 450));
          }
        } finally {
          tts.close();
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('Edge Neural TTS không phản hồi.');
    };

    const synthesizeFreeFallbackSegment = async (rawText: string): Promise<Buffer> => {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encodeURIComponent(
        rawText
      )}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          },
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) {
          if ((response.status === 429 || response.status >= 500) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          throw new Error(`Dịch vụ TTS dự phòng trả về HTTP ${response.status}.`);
        }
        const contentType = response.headers.get('content-type');
        const arr = await response.arrayBuffer();
        const buf = Buffer.from(arr);
        if (buf.length === 0) {
          throw new Error('Dịch vụ TTS dự phòng trả về âm thanh rỗng.');
        }
        if (looksLikeHtmlBuffer(buf, contentType)) {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          throw new Error(
            'Dịch vụ TTS miễn phí tạm thời trả về trang chặn HTML thay vì tệp âm thanh. Hãy rút ngắn đoạn đọc hoặc chuyển sang Gemini 3.8 Flash TTS.'
          );
        }
        return buf;
      }
      throw new Error('Dịch vụ TTS dự phòng không phản hồi âm thanh hợp lệ.');
    };

    try {
      const renderedSegments: Array<{
        audioBase64: string;
        mimeType: 'audio/mpeg';
        pauseAfterMs: number;
        rate: string;
        pitch: string;
        edgeVoice: string;
        playbackMultiplier: number;
      }> = [];

      let usedEdgeCount = 0;
      let usedFallbackCount = 0;
      let edgeFailedError: Error | null = null;

      for (let i = 0; i < plan.segments.length; i++) {
        const seg = plan.segments[i];
        try {
          const audioBuf = await synthesizeEdgeSegment(
            seg.edgeVoice,
            seg.text,
            seg.rate,
            seg.pitch || '+0Hz'
          );
          usedEdgeCount += 1;
          renderedSegments.push({
            audioBase64: audioBuf.toString('base64'),
            mimeType: 'audio/mpeg',
            pauseAfterMs: seg.pauseAfterMs,
            rate: seg.rate,
            pitch: seg.pitch || '+0Hz',
            edgeVoice: seg.edgeVoice,
            playbackMultiplier: 1
          });
        } catch (edgeErr) {
          edgeFailedError =
            edgeErr instanceof Error ? edgeErr : new Error('Edge Neural TTS tạm thời gián đoạn.');
          break;
        }
      }

      if (edgeFailedError) {
        if (strictVoiceConsistency) {
          res.status(503).json({
            error: `Edge Neural TTS tạm thời không phản hồi (${edgeFailedError.message}). Đã giữ khóa nhất quán giọng (chặn chuyển sang giọng dự phòng khác chất giọng) — hãy bấm Tạo lại hoặc chuyển sang Gemini TTS.`,
            voiceConsistencyBlockedFallback: true
          });
          return;
        }

        // Nếu cho phép dự phòng: render ĐỒNG NHẤT toàn bộ các đoạn bằng fallback (không trộn lẫn 2 giọng khác nhau trong 1 câu)
        // và giữ playbackMultiplier = 1 để không làm biến dạng cao độ giọng.
        renderedSegments.length = 0;
        usedEdgeCount = 0;
        for (let b = 0; b < plan.segments.length; b += 2) {
          const batch = plan.segments.slice(b, b + 2);
          const fallbackBuffers = await Promise.all(
            batch.map((rSeg) => synthesizeFreeFallbackSegment(rSeg.rawText))
          );
          batch.forEach((rSeg, idx) => {
            usedFallbackCount += 1;
            renderedSegments.push({
              audioBase64: fallbackBuffers[idx].toString('base64'),
              mimeType: 'audio/mpeg',
              pauseAfterMs: rSeg.pauseAfterMs,
              rate: rSeg.rate,
              pitch: '+0Hz',
              edgeVoice: rSeg.edgeVoice,
              playbackMultiplier: 1
            });
          });
        }
      }

      const fallbackUsed = usedFallbackCount > 0;
      const provider = fallbackUsed
        ? ('free-tts-fallback' as const)
        : ('edge-neural' as const);
      const finalVoiceLabel = fallbackUsed
        ? `Free Vietnamese TTS (${plan.voiceLabel.replace(/vi-VN-\w+\s*/, '').replace(/[()]/g, '') || 'Tiêu chuẩn'})`
        : plan.voiceLabel;

      res.status(200).json({
        segments: renderedSegments,
        model: 'edge-neural-tts' as const,
        provider,
        fallbackUsed,
        voiceLabel: finalVoiceLabel,
        appliedRatesSummary: plan.appliedRatesSummary,
        estimatedCostUsd: 0
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Lỗi tạo giọng đọc miễn phí (No-Key TTS): ${err.message}`
            : 'Không thể tổng hợp giọng đọc miễn phí.'
      });
    }
  });

  // 4b. Tạo Giọng đọc tiếng Việt (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`) — hỗ trợ cả Đơn thoại & Đối thoại 2 người (tích hợp từ Phonic Studio)
  router.post('/media/tts', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const isDualMode = body.mode === 'dual';
    // Phonic Studio gọi trực tiếp Gemini 3.8 TTS (model chạy được trên GEMINI_API_KEY miễn phí, không thuộc nhóm paid-only)
    const directPhonicTts = body.directPhonicTts === true || body.source === 'phonic_studio';

    if (!channelId) {
      res.status(400).json({ error: 'Thiếu channelId.' });
      return;
    }

    const parseValidatedMediaModel = (rawVal: unknown): string | null => {
      if (typeof rawVal !== 'string') return null;
      const clean = rawVal.trim().replace(/^models\//i, '');
      if (!clean) return null;
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        throw new Error(`Tên model không hợp lệ: "${clean}"`);
      }
      return clean;
    };

    let requestedOverrideModel: string | null = null;
    try {
      requestedOverrideModel = parseValidatedMediaModel(body.model);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Tên model TTS không hợp lệ.' });
      return;
    }

    const supportsSpeechMetadata = (modelId: string): boolean =>
      /^gemini-3\.8-/i.test(modelId) || !/^gemini-2\.5-/i.test(modelId);

    // Luồng Đối thoại 2 người (Dual-Speaker) của Phonic Studio
    if (isDualMode) {
      const validated = validateTtsRequest(body);
      if (!validated.ok || validated.data.mode !== 'dual') {
        res.status(400).json({
          error: validated.ok ? 'Dữ liệu đối thoại 2 người không hợp lệ.' : validated.error
        });
        return;
      }

      const dualData = validated.data;
      const totalChars = dualData.turns.reduce((sum, t) => sum + t.text.length, 0);
      const targetDualTtsModel =
        requestedOverrideModel ||
        (hasExplicitTtsModelConfig() ? getConfiguredTtsModel() : MODEL_TTS_PRO);

      let reservedUsd = 0;
      let shouldTrackBudget = true;
      const estimatedUsd = estimateMediaCallCostUsd({
        mediaKind: 'voice',
        model: targetDualTtsModel,
        inputChars: totalChars
      });

      if (!directPhonicTts) {
        const gate = await evaluateModeGateServer({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: 'voice',
          requestedTtsModel:
            targetDualTtsModel === MODEL_TTS_LITE ? MODEL_TTS_LITE : MODEL_TTS_PRO
        });

        if (!gate.allowed) {
          res.status(gate.httpStatus).json({
            error: gate.reasonVi,
            errorCode: gate.errorCode,
            productionMode: gate.productionMode
          });
          return;
        }

        const reservation = await reserveBudgetTransactional({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: 'voice',
          estimatedUsd
        });

        if (!reservation.allowed) {
          res.status(402).json({
            error: reservation.reasonVi,
            exceededScope: reservation.exceededScope,
            channelLedger: reservation.channelLedger
          });
          return;
        }
        reservedUsd = reservation.reservedUsd;
      } else {
        shouldTrackBudget = false;
      }

      try {
        const useSpeechMeta = supportsSpeechMetadata(targetDualTtsModel);
        const resolvedDualSeed = computeCharacterVoiceSeed({
          channelId,
          speakerCode: `DUAL_${dualData.speakerA.name}_${dualData.speakerB.name}`,
          voicePreset: dualData.speakerA.voicePreset,
          customSeed: dualData.voiceSeed
        });
        const { Modality } = await loadGenAiSdk();
        const { response } = await callGeminiTtsDeterministic(
          (ai, det) =>
            ai.models.generateContent({
              model: targetDualTtsModel,
              contents: [
                {
                  role: 'user',
                  parts: useSpeechMeta
                    ? dualData.turns.map((turn) => {
                        const speaker = turn.speakerKey === 'A' ? dualData.speakerA : dualData.speakerB;
                        return {
                          text: `${speaker.name}: ${turn.text}`,
                          speechMetadata: {
                            speaker: speaker.name,
                            ...(speaker.style ? { style: speaker.style } : {})
                          }
                        } as unknown as { text: string };
                      })
                    : [
                        {
                          text: dualData.turns
                            .map((turn) => {
                              const speaker =
                                turn.speakerKey === 'A' ? dualData.speakerA : dualData.speakerB;
                              return `${speaker.name}: ${turn.text}`;
                            })
                            .join('\n')
                        }
                      ]
                }
              ],
              config: {
                responseModalities: [Modality.AUDIO],
                ...(typeof det.seed === 'number' ? { seed: det.seed } : {}),
                ...(typeof det.temperature === 'number' ? { temperature: det.temperature } : {}),
                speechConfig: {
                  multiSpeakerVoiceConfig: {
                    speakerVoiceConfigs: [
                      {
                        speaker: dualData.speakerA.name,
                        voiceConfig: {
                          prebuiltVoiceConfig: { voiceName: dualData.speakerA.voicePreset }
                        }
                      },
                      {
                        speaker: dualData.speakerB.name,
                        voiceConfig: {
                          prebuiltVoiceConfig: { voiceName: dualData.speakerB.voicePreset }
                        }
                      }
                    ]
                  }
                }
              }
            }),
          resolvedDualSeed,
          0.1,
          targetDualTtsModel
        );

        const inlineAudio =
          response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
            ?.data || '';
        if (!inlineAudio) {
          throw new Error(`Model ${targetDualTtsModel} không trả về dữ liệu âm thanh đối thoại.`);
        }

        const rawBytes = new Uint8Array(Buffer.from(inlineAudio, 'base64'));
        const check = measureWavDurationFromBytes(rawBytes);
        let finalBytes = rawBytes;
        if (!check.valid) {
          const header = buildWavHeader({
            dataByteLength: rawBytes.byteLength,
            sampleRate: 24000,
            numChannels: 1,
            bitsPerSample: 16
          });
          finalBytes = new Uint8Array(44 + rawBytes.byteLength);
          finalBytes.set(header, 0);
          finalBytes.set(rawBytes, 44);
        }
        const combined = concatenateGeminiWavBuffers([finalBytes], 0);
        const base64Wav = Buffer.from(combined.wavBytes).toString('base64');

        const ledger = shouldTrackBudget
          ? await settleBudgetTransactional({
              ownerId: uid,
              channelId,
              itemId,
              mediaKind: 'voice',
              reservedUsd,
              actualUsd: estimatedUsd
            })
          : undefined;

        res.status(200).json({
          slotKey: 'master_voiceover',
          modelUsed: targetDualTtsModel,
          voicePreset: `${dualData.speakerA.name} (${dualData.speakerA.voicePreset}) & ${dualData.speakerB.name} (${dualData.speakerB.voicePreset})`,
          voiceSeedUsed: resolvedDualSeed,
          voiceConsistencyLocked: true,
          chunksCount: dualData.turns.length,
          durationSec: combined.durationSec,
          sampleRate: combined.sampleRate,
          mimeType: 'audio/wav',
          dataUrl: `data:audio/wav;base64,${base64Wav}`,
          estimatedCostUsd: shouldTrackBudget ? estimatedUsd : 0,
          ...(ledger ? { channelLedger: ledger } : {})
        });
      } catch (err) {
        if (shouldTrackBudget && reservedUsd > 0) {
          await releaseBudgetTransactional({
            ownerId: uid,
            channelId,
            reservedUsd
          });
        }
        if (isQuota429Error(err)) {
          const formattedQuota = formatGeminiQuotaErrorMessage(
            targetDualTtsModel,
            err,
            'Bạn có thể chọn model TTS khác hoặc chuyển sang engine Miễn phí Edge Neural VI ($0).'
          );
          res.status(429).json({
            modelUsed: targetDualTtsModel,
            errorType: 'QUOTA_EXCEEDED',
            quotaDetails: formattedQuota.details,
            error: formattedQuota.message
          });
          return;
        }
        const cleanMsg =
          err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : 'Lỗi tạo giọng đọc đối thoại TTS.';
        res.status(502).json({
          error: `Lỗi tạo giọng đọc đối thoại TTS (model: ${targetDualTtsModel}): ${cleanMsg}. Bạn có thể chọn model TTS khác hoặc chuyển sang engine Miễn phí Edge Neural VI ($0).`
        });
      }
      return;
    }

    // Luồng Đơn thoại tiêu chuẩn
    const rawScriptVi = String(body.textVi || body.text || body.clean_text_vi || '').trim();
    const voicePreset = String(body.voicePreset || body.voice_preset || 'Kore').trim();
    const speakingStyle = String(
      body.speakingStylePrompt ||
        body.speaking_style_prompt ||
        'Đọc rõ ràng, tự nhiên, truyền cảm'
    ).trim();
    const configuredTtsModel = getConfiguredTtsModel();
    const requestedModel = requestedOverrideModel || configuredTtsModel;

    if (!rawScriptVi) {
      res.status(400).json({ error: 'Thiếu nội dung kịch bản tiếng Việt (textVi).' });
      return;
    }

    let effectiveTtsModel: string = requestedModel;
    let shouldTrackBudget = true;
    let reservedUsd = 0;

    if (!directPhonicTts) {
      const gate = await evaluateModeGateServer({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'voice',
        requestedTtsModel:
          requestedModel === MODEL_TTS_PRO ? MODEL_TTS_PRO : MODEL_TTS_LITE
      });

      if (!gate.allowed) {
        res.status(gate.httpStatus).json({
          error: gate.reasonVi,
          errorCode: gate.errorCode,
          productionMode: gate.productionMode
        });
        return;
      }
      // Giữ nguyên model TTS tùy chỉnh do người dùng cấu hình (.env/override), không tự chuyển sang model khác
      effectiveTtsModel =
        requestedModel === MODEL_TTS_PRO || requestedModel === MODEL_TTS_LITE
          ? gate.effectiveTtsModel
          : requestedModel;
    } else {
      shouldTrackBudget = false;
    }

    const cleanScript = directPhonicTts ? rawScriptVi : sanitizeScriptForTts(rawScriptVi);
    const chunks = directPhonicTts
      ? chunkPhonicScriptPreservingCues(cleanScript, 1600)
      : chunkTextForTts(cleanScript, 1200);
    if (chunks.length === 0) {
      res.status(400).json({ error: 'Kịch bản sau khi lọc ghi chú đạo diễn bị rỗng.' });
      return;
    }

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'voice',
      model: effectiveTtsModel,
      inputChars: cleanScript.length
    });

    if (shouldTrackBudget) {
      const reservation = await reserveBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'voice',
        estimatedUsd
      });

      if (!reservation.allowed) {
        res.status(402).json({
          error: reservation.reasonVi,
          exceededScope: reservation.exceededScope,
          channelLedger: reservation.channelLedger
        });
        return;
      }
      reservedUsd = reservation.reservedUsd;
    }

    try {
      const wavBuffers: Uint8Array[] = [];
      const useSpeechMeta = supportsSpeechMetadata(effectiveTtsModel);
      const speakerLabel =
        typeof body.speakerLabel === 'string' && body.speakerLabel.trim().length > 0
          ? body.speakerLabel.trim().slice(0, 80)
          : '';
      const rawVoiceSeed = body.voiceSeed;
      const resolvedVoiceSeed = computeCharacterVoiceSeed({
        channelId,
        speakerCode: speakerLabel || `SINGLE_${voicePreset}`,
        voicePreset: voicePreset as PhonicVoicePreset,
        customSeed:
          typeof rawVoiceSeed === 'number' && Number.isFinite(rawVoiceSeed) && rawVoiceSeed >= 1
            ? rawVoiceSeed
            : null
      });

      for (const chunkText of chunks) {
        const speechMetaObj: Record<string, string> = {};
        if (speakerLabel) speechMetaObj.speaker = speakerLabel;
        if (speakingStyle) speechMetaObj.style = speakingStyle;

        const partPayload = useSpeechMeta
          ? ({
              text: chunkText,
              ...(Object.keys(speechMetaObj).length > 0 ? { speechMetadata: speechMetaObj } : {})
            } as unknown as { text: string })
          : {
              text: speakingStyle ? `(${speakingStyle})\n${chunkText}` : chunkText
            };

        const { Modality } = await loadGenAiSdk();
        const { response } = await callGeminiTtsDeterministic(
          (ai, det) =>
            ai.models.generateContent({
              model: effectiveTtsModel,
              contents: [
                {
                  role: 'user',
                  parts: [partPayload]
                }
              ],
              config: {
                responseModalities: [Modality.AUDIO],
                ...(typeof det.seed === 'number' ? { seed: det.seed } : {}),
                ...(typeof det.temperature === 'number' ? { temperature: det.temperature } : {}),
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: voicePreset
                    }
                  }
                }
              }
            }),
          resolvedVoiceSeed,
          0.1,
          effectiveTtsModel
        );

        const inlineAudio =
          response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
            ?.data || '';
        if (!inlineAudio) {
          throw new Error(`Model ${effectiveTtsModel} không trả về dữ liệu âm thanh PCM/WAV.`);
        }
        const rawBytes = new Uint8Array(Buffer.from(inlineAudio, 'base64'));
        const check = measureWavDurationFromBytes(rawBytes);
        if (!check.valid) {
          const header = buildWavHeader({
            dataByteLength: rawBytes.byteLength,
            sampleRate: 24000,
            numChannels: 1,
            bitsPerSample: 16
          });
          const withHeader = new Uint8Array(44 + rawBytes.byteLength);
          withHeader.set(header, 0);
          withHeader.set(rawBytes, 44);
          wavBuffers.push(withHeader);
        } else {
          wavBuffers.push(rawBytes);
        }
      }

      const combined = concatenateGeminiWavBuffers(wavBuffers, 180);
      const base64Wav = Buffer.from(combined.wavBytes).toString('base64');

      const ledger = shouldTrackBudget
        ? await settleBudgetTransactional({
            ownerId: uid,
            channelId,
            itemId,
            mediaKind: 'voice',
            reservedUsd,
            actualUsd: estimatedUsd
          })
        : undefined;

      res.status(200).json({
        slotKey: 'master_voiceover',
        modelUsed: effectiveTtsModel,
        voicePreset,
        voiceSeedUsed: resolvedVoiceSeed,
        voiceConsistencyLocked: true,
        chunksCount: chunks.length,
        durationSec: combined.durationSec,
        sampleRate: combined.sampleRate,
        mimeType: 'audio/wav',
        dataUrl: `data:audio/wav;base64,${base64Wav}`,
        estimatedCostUsd: shouldTrackBudget ? estimatedUsd : 0,
        ...(ledger ? { channelLedger: ledger } : {})
      });
    } catch (err) {
      if (shouldTrackBudget && reservedUsd > 0) {
        await releaseBudgetTransactional({
          ownerId: uid,
          channelId,
          reservedUsd
        });
      }
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          effectiveTtsModel,
          err,
          'Bạn có thể chọn model TTS khác, chuyển sang engine Miễn phí Edge Neural VI ($0) hoặc tải file thu âm sẵn có.'
        );
        res.status(429).json({
          modelUsed: effectiveTtsModel,
          errorType: 'QUOTA_EXCEEDED',
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      const cleanMsg =
        err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : 'Lỗi tạo giọng đọc TTS.';
      res.status(502).json({
        error: `Lỗi tạo giọng đọc TTS (model: ${effectiveTtsModel}): ${cleanMsg}. Bạn có thể chọn model TTS khác, chuyển sang engine Miễn phí Edge Neural VI ($0) hoặc tải file thu âm sẵn có.`
      });
    }
  });

  // 5. Tạo Nhạc nền không lời (MODEL_MUSIC — ví dụ `lyria-3-clip-preview` / `lyria-3-pro-preview`; KHÔNG tự fallback model)
  router.post('/media/music', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const directPhonicMusic = body.directPhonicMusic === true || body.source === 'phonic_studio';
    const promptEn = String(
      body.promptEn || 'Modern clean instrumental background music, no vocals'
    ).trim();

    let requestedMusicModel = '';
    if (typeof body.model === 'string' && body.model.trim()) {
      const clean = body.model.trim().replace(/^models\//i, '');
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        res.status(400).json({ error: `Tên model nhạc nền không hợp lệ: "${clean}"` });
        return;
      }
      requestedMusicModel = clean;
    }
    const targetMusicModel = requestedMusicModel || getConfiguredMusicModel();

    if (!channelId) {
      res.status(400).json({ error: 'Thiếu channelId.' });
      return;
    }

    let shouldTrackBudget = true;
    let reservedUsd = 0;

    if (!directPhonicMusic) {
      const gate = await evaluateModeGateServer({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'music'
      });

      if (!gate.allowed) {
        res.status(gate.httpStatus).json({
          error: gate.reasonVi,
          errorCode: gate.errorCode,
          productionMode: gate.productionMode
        });
        return;
      }
    } else {
      shouldTrackBudget = false;
    }

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'music',
      model: targetMusicModel
    });

    if (shouldTrackBudget) {
      const reservation = await reserveBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'music',
        estimatedUsd
      });

      if (!reservation.allowed) {
        res.status(402).json({
          error: reservation.reasonVi,
          exceededScope: reservation.exceededScope,
          channelLedger: reservation.channelLedger
        });
        return;
      }
      reservedUsd = reservation.reservedUsd;
    }

    try {
      const ai = await getGenAiClient();
      const responseStream = await ai.models.generateContentStream({
        model: targetMusicModel,
        contents: `${promptEn}. Instrumental only, no vocals, no lyrics.`
      });

      const audioChunks: Buffer[] = [];
      let lyrics = '';
      let mimeType = 'audio/mpeg';

      for await (const chunk of responseStream) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (audioChunks.length === 0 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
          }
          if (part.text) {
            lyrics += part.text;
          }
        }
      }

      if (audioChunks.length === 0) {
        throw new Error(`Model ${targetMusicModel} không trả về dữ liệu âm thanh.`);
      }

      const audioBase64 = Buffer.concat(audioChunks).toString('base64');
      const ledger = shouldTrackBudget
        ? await settleBudgetTransactional({
            ownerId: uid,
            channelId,
            itemId,
            mediaKind: 'music',
            reservedUsd,
            actualUsd: estimatedUsd
          })
        : undefined;

      res.status(200).json({
        slotKey: 'background_music',
        modelUsed: targetMusicModel,
        mimeType,
        dataUrl: `data:${mimeType};base64,${audioBase64}`,
        ...(lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
        estimatedCostUsd: shouldTrackBudget ? estimatedUsd : 0,
        ...(ledger ? { channelLedger: ledger } : {})
      });
    } catch (err) {
      if (shouldTrackBudget && reservedUsd > 0) {
        await releaseBudgetTransactional({
          ownerId: uid,
          channelId,
          reservedUsd
        });
      }
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          targetMusicModel,
          err,
          'Bạn có thể chọn model nhạc khác, dùng Bộ tổng hợp trình duyệt ($0 WAV) hoặc tạo nhạc trên Gemini Web.'
        );
        res.status(429).json({
          modelUsed: targetMusicModel,
          errorType: 'QUOTA_EXCEEDED',
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      const cleanMsg =
        err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : 'Lỗi gọi Lyria Music API.';
      res.status(502).json({
        error: `Lỗi gọi Lyria Music API (model: ${targetMusicModel}): ${cleanMsg}. Bạn có thể chọn model nhạc khác, dùng Bộ tổng hợp trình duyệt ($0 WAV) hoặc tạo nhạc trên Gemini Web.`
      });
    }
  });

  // 6. Khởi tạo Job Video Bất đồng bộ (`gemini-omni-1.2-flash` qua Interactions API)
  router.post('/media/video/jobs', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const outputId = String(body.outputId || 'output_video').trim();
    const slotKey = String(body.slotKey || 'scene_1_video').trim();
    const sceneNumber = typeof body.sceneNumber === 'number' ? body.sceneNumber : 1;
    const requestedResolution = (body.resolution as '360p' | '720p' | '1080p') || undefined;
    const requestedDurationSec = Number(body.durationSec) || 6;
    const aspectRatio = String(body.aspectRatio || '9:16') as '9:16' | '16:9';
    const promptEn = ensureNoTextPromptSuffix(String(body.promptEn || '').trim());

    if (!channelId || !promptEn) {
      res.status(400).json({ error: 'Thiếu channelId hoặc promptEn cho video.' });
      return;
    }

    const gate = await evaluateModeGateServer({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: 'video',
      requestedResolution,
      requestedDurationSec,
      sceneNumber,
      hasApproved360pDraftForScene: Boolean(body.hasApproved360pDraftForScene)
    });

    if (!gate.allowed) {
      res.status(gate.httpStatus).json({
        error: gate.reasonVi,
        errorCode: gate.errorCode,
        productionMode: gate.productionMode
      });
      return;
    }

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'video',
      model: MODEL_VIDEO_OMNI,
      resolution: gate.effectiveResolution,
      durationSec: gate.effectiveDurationSec
    });

    const reservation = await reserveBudgetTransactional({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: 'video',
      estimatedUsd
    });

    if (!reservation.allowed) {
      res.status(402).json({
        error: reservation.reasonVi,
        exceededScope: reservation.exceededScope,
        channelLedger: reservation.channelLedger
      });
      return;
    }

    // Parse optional Omni Flash multimodal references (Start Frame + End Frame + Character Sheets, tối đa 6 ảnh)
    const allowedVideoRefMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const normalizeVideoRef = (
      raw: unknown,
      fallbackRole: 'start_frame' | 'end_frame' | 'character_sheet'
    ): { role: string; label: string; mimeType: string; base64Data: string } | null => {
      if (!raw || typeof raw !== 'object') return null;
      const obj = raw as Record<string, unknown>;
      const mimeType = String(obj.mimeType || 'image/jpeg').trim().toLowerCase();
      const base64Data = String(obj.base64Data || '')
        .trim()
        .replace(/^data:[^;]+;base64,/i, '');
      if (!allowedVideoRefMimes.has(mimeType) || !base64Data || base64Data.length > 4_000_000) {
        return null;
      }
      return {
        role: String(obj.role || fallbackRole),
        label: String(obj.label || fallbackRole).trim().slice(0, 120),
        mimeType,
        base64Data
      };
    };

    const videoRefs: Array<{ role: string; label: string; mimeType: string; base64Data: string }> = [];
    const parsedStart = normalizeVideoRef(body.startFrame, 'start_frame');
    if (parsedStart) videoRefs.push(parsedStart);
    const parsedEnd = normalizeVideoRef(body.endFrame, 'end_frame');
    if (parsedEnd) videoRefs.push(parsedEnd);
    const rawCharRefs = Array.isArray(body.characterRefs) ? body.characterRefs : [];
    for (const item of rawCharRefs) {
      if (videoRefs.length >= 6) break;
      const parsedChar = normalizeVideoRef(item, 'character_sheet');
      if (parsedChar) videoRefs.push(parsedChar);
    }
    const previousInteractionId =
      typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim().length > 0
        ? body.previousInteractionId.trim().slice(0, 256)
        : null;

    const nowIso = new Date().toISOString();
    const jobId = `vjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const ai = (await getGenAiClient()) as unknown as {
        interactions?: {
          create: (cfg: Record<string, unknown>) => Promise<{
            id?: string;
            status?: string;
            output_video?: { data?: string; mime_type?: string };
            outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
          }>;
        };
      };

      let interactionId: string | null = null;
      let initialStatus: MediaGenerationJob['status'] = 'running';
      let inlineDataUrl: string | null = null;

      if (ai.interactions?.create) {
        const inputParts: Array<Record<string, unknown>> = [];
        for (const ref of videoRefs) {
          inputParts.push({
            type: 'image',
            mime_type: ref.mimeType,
            data: ref.base64Data
          });
        }
        inputParts.push({ type: 'text', text: promptEn });

        const createPayload: Record<string, unknown> = {
          model: MODEL_VIDEO_OMNI,
          input: inputParts,
          response_modalities: ['video'],
          background: true,
          store: true,
          generation_config: {
            aspect_ratio: aspectRatio === '16:9' ? '16:9' : '9:16',
            resolution: gate.effectiveResolution,
            duration_seconds: gate.effectiveDurationSec
          }
        };
        if (previousInteractionId) {
          createPayload.previous_interaction_id = previousInteractionId;
        }

        const interaction = await ai.interactions.create(createPayload);
        interactionId = interaction.id || null;
        const vidOut =
          interaction.outputs?.find((o) => o.type === 'video' && o.data) ||
          (interaction.output_video?.data
            ? {
                data: interaction.output_video.data,
                mime_type: interaction.output_video.mime_type || 'video/mp4'
              }
            : null);
        if (vidOut?.data) {
          initialStatus = 'completed';
          inlineDataUrl = `data:${vidOut.mime_type || 'video/mp4'};base64,${vidOut.data}`;
        }
      } else {
        throw new Error(
          'SDK hiện tại hoặc khóa môi trường chưa bật quyền Interactions API cho gemini-omni-1.2-flash.'
        );
      }

      const job: MediaGenerationJob = {
        id: jobId,
        ownerId: uid,
        channelId,
        itemId,
        outputId,
        sceneNumber,
        slotKey,
        mediaKind: 'video',
        model: MODEL_VIDEO_OMNI,
        status: initialStatus,
        interactionId,
        resolution: gate.effectiveResolution,
        durationSec: gate.effectiveDurationSec,
        reservedUsd: initialStatus === 'completed' ? 0 : reservation.reservedUsd,
        actualUsd: initialStatus === 'completed' ? estimatedUsd : 0,
        inlineBase64DataUrl: inlineDataUrl,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      if (initialStatus === 'completed') {
        await settleBudgetTransactional({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: 'video',
          reservedUsd: reservation.reservedUsd,
          actualUsd: estimatedUsd
        });
      }

      await saveMediaJobServer(job);
      res.status(202).json({ job });
    } catch (err) {
      await releaseBudgetTransactional({
        ownerId: uid,
        channelId,
        reservedUsd: reservation.reservedUsd
      });
      res.status(502).json({
        error:
          err instanceof Error
            ? `Không thể khởi tạo Job Video API: ${err.message}. Hãy dùng nút "Mở Google Flow" (1.000 AI credits/tháng trong gói Google AI Pro) để tạo video miễn phí.`
            : 'Không thể khởi tạo Job Video API.'
      });
    }
  });

  // 7. Poll trạng thái Job Video (`GET /api/media/video/jobs/:jobId`)
  router.get('/media/video/jobs/:jobId', requireAuth, async (req: Request, res: Response) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const uid = authReq.user?.uid || '';
      const jobId = String(req.params.jobId || '').trim();
      const channelId = String(req.query.channelId || '').trim();

      const job = await getMediaJobServer(uid, channelId, jobId);
      if (!job) {
        res.status(404).json({ error: 'Không tìm thấy bản ghi Job Video.' });
        return;
      }

      if (job.status === 'completed' || job.status === 'failed' || job.status === 'canceled') {
        res.status(200).json({ job });
        return;
      }

      if (job.interactionId) {
        const ai = (await getGenAiClient()) as unknown as {
          interactions?: {
            get: (id: string) => Promise<{
              status?: string;
              error?: { message?: string };
              output_video?: { data?: string; mime_type?: string };
              outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
            }>;
          };
        };

        if (ai.interactions?.get) {
          const remote = await ai.interactions.get(job.interactionId);
          const remoteStatus = String(remote.status || '').toLowerCase();
          if (remoteStatus === 'completed' || remoteStatus === 'succeeded') {
            const vidOut =
              remote.outputs?.find((o) => o.type === 'video' && o.data) ||
              (remote.output_video?.data
                ? {
                    data: remote.output_video.data,
                    mime_type: remote.output_video.mime_type || 'video/mp4'
                  }
                : null);
            const actualCost = job.reservedUsd;
            await settleBudgetTransactional({
              ownerId: uid,
              channelId: job.channelId,
              itemId: job.itemId,
              mediaKind: 'video',
              reservedUsd: job.reservedUsd,
              actualUsd: actualCost
            });
            job.status = 'completed';
            job.actualUsd = actualCost;
            job.reservedUsd = 0;
            if (vidOut?.data) {
              job.inlineBase64DataUrl = `data:${vidOut.mime_type || 'video/mp4'};base64,${
                vidOut.data
              }`;
            }
            job.updatedAt = new Date().toISOString();
            await saveMediaJobServer(job);
          } else if (remoteStatus === 'failed' || remoteStatus === 'cancelled') {
            await releaseBudgetTransactional({
              ownerId: uid,
              channelId: job.channelId,
              reservedUsd: job.reservedUsd
            });
            job.status = remoteStatus === 'cancelled' ? 'canceled' : 'failed';
            job.reservedUsd = 0;
            job.errorMessage = remote.error?.message || 'Job Video thất bại từ phía máy chủ.';
            job.updatedAt = new Date().toISOString();
            await saveMediaJobServer(job);
          }
        }
      }

      res.status(200).json({ job });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Lỗi kiểm tra trạng thái Job Video.'
      });
    }
  });

  // 7b. Kiểm tra lệch cảnh tự động bằng AI Vision (Gemini Vision Continuity QA)
  router.post(
    '/media/continuity-audit',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const validated = validateContinuityAuditPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const payload = validated.data;

      try {
        const [{ Type }, ai] = await Promise.all([loadGenAiSdk(), getGenAiClient()]);
        const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];

        payload.references.forEach((ref, idx) => {
          parts.push({
            text: `[LOCKED REFERENCE ${idx + 1} — Role: ${ref.role} — ${cleanReferenceLabelEn(ref.label)}]`
          });
          parts.push({
            inlineData: {
              data: ref.base64Data,
              mimeType: ref.mimeType
            }
          });
        });

        parts.push({
          text: `[CANDIDATE RENDERED FRAME TO AUDIT — Shot ${payload.shotCode || payload.slotKey}]`
        });
        parts.push({
          inlineData: {
            data: payload.targetImage.base64Data,
            mimeType: payload.targetImage.mimeType
          }
        });

        const expected = payload.expectedSummary || {};
        const expectationLines = [
          expected.charactersEn ? `Expected Characters DNA:\n${expected.charactersEn}` : '',
          expected.locationEn ? `Expected Locked Location:\n${expected.locationEn}` : '',
          expected.styleEn ? `Expected Master Style & Color Lock:\n${expected.styleEn}` : '',
          expected.actionEn ? `Expected Shot Action:\n${expected.actionEn}` : '',
          expected.continuityNoteEn ? `Continuity State Note:\n${expected.continuityNoteEn}` : ''
        ]
          .filter(Boolean)
          .join('\n\n');

        parts.push({
          text: [
            `Compare the CANDIDATE RENDERED FRAME against the LOCKED REFERENCES and the EXPECTED SPECIFICATIONS below.`,
            expectationLines || 'Evaluate visual consistency, identity preservation, wardrobe fidelity, environment geometry, lighting, and absence of stray text/watermarks.',
            `Score strictly from 0 to 100 on 4 dimensions: character (face/hair/age), outfit (clothes/accessories), location (room architecture/furniture/props), styleColor (lighting/lens/color grading).`,
            `List concrete drift issues in Vietnamese (driftIssuesVi) — empty array only if there are zero noticeable issues.`,
            `Write a concise, actionable English correction directive (fixPromptPatchEn) describing ONLY what must be fixed when regenerating this shot (or empty string if overallScore >= 90 and no fixes needed).`
          ].join('\n\n')
        });

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            systemInstruction:
              'You are a strict film continuity supervisor auditing AI-generated storyboard frames for character identity drift, wardrobe mismatch, location/prop discontinuity, color/lighting shift, and unwanted text/watermarks. Return valid JSON matching the exact schema.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallScore: { type: Type.INTEGER },
                scores: {
                  type: Type.OBJECT,
                  properties: {
                    character: { type: Type.INTEGER },
                    outfit: { type: Type.INTEGER },
                    location: { type: Type.INTEGER },
                    styleColor: { type: Type.INTEGER }
                  },
                  required: ['character', 'outfit', 'location', 'styleColor']
                },
                driftIssuesVi: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                fixPromptPatchEn: { type: Type.STRING }
              },
              required: ['overallScore', 'scores', 'driftIssuesVi', 'fixPromptPatchEn']
            }
          }
        });

        const rawText = (response.text || '').trim();
        if (!rawText) {
          res.status(502).json({ error: 'Gemini Vision không trả về kết quả phân tích.' });
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (!jsonMatch) {
            res.status(502).json({ error: 'Không thể đọc JSON kiểm duyệt từ Gemini Vision.' });
            return;
          }
          parsed = JSON.parse(jsonMatch[0]);
        }

        const audit = normalizeVisionAuditResponse(parsed, {
          slotKey: payload.slotKey,
          sceneNumber: payload.sceneNumber,
          shotCode: payload.shotCode
        });

        res.status(200).json({ audit });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        if ((err as { code?: string })?.code === 'MISSING_API_KEY') {
          res.status(503).json({ error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ để chạy kiểm duyệt AI Vision.' });
          return;
        }
        if (isQuota429Error(err)) {
          const quota = formatGeminiQuotaErrorMessage('gemini-4-hydrogen', err);
          res.status(429).json({ error: quota.message, quotaDetails: quota.details });
          return;
        }
        const cleanMsg = extractCleanGeminiRpcMessage(rawMsg);
        res.status(500).json({ error: `Lỗi kiểm duyệt AI Vision: ${cleanMsg}` });
      }
    }
  );

  // 8. Chạy bộ 36 kịch bản kiểm thử toàn trình 12 Agent (Bước 1 -> Bước 9), 5 Chế độ Sản xuất & Google Drive
  router.post(
    '/testing/run-three-agents-suite',
    requireAuth,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as {
          mode?: 'mock' | 'live_api';
          sourceMode?: 'sandbox_12_steps' | 'selected_channel';
          customChannelContext?: {
            channel?: any;
            outputs?: any[];
          };
        };
        const { runThreeAgentsVerificationSuite } = await import('./threeAgentsTestSuite');
        const report = await runThreeAgentsVerificationSuite({
          mode: body.mode === 'live_api' ? 'live_api' : 'mock',
          sourceMode:
            body.sourceMode === 'selected_channel' ? 'selected_channel' : 'sandbox_12_steps',
          customChannelContext: body.customChannelContext
        });
        res.status(200).json(report);
      } catch (err) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Không thể thực thi bộ kiểm thử toàn trình 12 Agent.'
        });
      }
    }
  );
}
