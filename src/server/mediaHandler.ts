import { Router, Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Modality } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import {
  MODEL_IMAGE_GEN,
  MODEL_MUSIC_LYRIA,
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
  getPixelDimensions,
  type CleanFrameImageSize,
  type SupportedAspectRatio
} from '../utils/cleanFrameStoryboard';
import {
  planEdgeTtsSegments,
  validateTtsRequest
} from '../utils/phonicStudioEngine';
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

function getGenAiClient(apiVersion?: 'v1alpha' | 'v1beta'): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
    (err as Error & { code?: string }).code = 'MISSING_API_KEY';
    throw err;
  }
  return new GoogleGenAI({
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

async function generateTtsWithRetry<T>(
  fn: (ai: GoogleGenAI) => Promise<T>,
  maxRetries = 2
): Promise<T> {
  // Dùng v1alpha như Phonic Studio độc lập, tự động dự phòng sang v1beta nếu API từ chối apiVersion
  let activeVersion: 'v1alpha' | 'v1beta' = 'v1alpha';
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const ai = getGenAiClient(activeVersion);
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
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('429') ||
        lower.includes('unavailable') ||
        lower.includes('timeout');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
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
  const positive = prompt
    .replace(/Strictly clean photographic frame only:.*$/is, '')
    .replace(/,?\s*no text,?\s*no letters,?\s*no watermark,?\s*no typography\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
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

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'image',
      model: MODEL_IMAGE_GEN,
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

    try {
      const ai = getGenAiClient();
      const cleanPrompt = ensureNoTextPromptSuffix(rawPrompt);
      const response = await ai.models.generateContent({
        model: MODEL_IMAGE_GEN,
        contents: cleanPrompt,
        config: {
          imageConfig: {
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
        throw new Error('Mô hình ảnh không trả về dữ liệu inlineData.');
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
        modelUsed: MODEL_IMAGE_GEN,
        imageSize,
        aspectRatio: normalizedRatio,
        promptUsed: cleanPrompt,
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
      res.status(502).json({
        error:
          err instanceof Error
            ? `Lỗi gọi Gemini Image API: ${err.message}. Bạn có thể chuyển sang engine Miễn phí (AI Horde $0) hoặc sao chép Prompt sang Gemini Web.`
            : 'Lỗi gọi Gemini Image API.'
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

    const synthesizeEdgeSegment = async (
      edgeVoice: string,
      escapedXmlText: string,
      rate: string
    ): Promise<Buffer> => {
      const tts = new MsEdgeTTS({ connectionTimeoutMs: 2500, synthesisTimeoutMs: 3500 });
      try {
        await tts.setMetadata(edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
        const { audioStream } = tts.toStream(escapedXmlText, {
          pitch: '+0Hz',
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
      } finally {
        tts.close();
      }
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
        edgeVoice: string;
        playbackMultiplier: number;
      }> = [];

      let edgeDisabledForRequest = false;
      let usedEdgeCount = 0;
      let usedFallbackCount = 0;

      for (let i = 0; i < plan.segments.length; i++) {
        const seg = plan.segments[i];
        if (!edgeDisabledForRequest) {
          try {
            const audioBuf = await synthesizeEdgeSegment(seg.edgeVoice, seg.text, seg.rate);
            usedEdgeCount += 1;
            renderedSegments.push({
              audioBase64: audioBuf.toString('base64'),
              mimeType: 'audio/mpeg',
              pauseAfterMs: seg.pauseAfterMs,
              rate: seg.rate,
              edgeVoice: seg.edgeVoice,
              playbackMultiplier: 1
            });
            continue;
          } catch {
            edgeDisabledForRequest = true;
          }
        }

        const remaining = plan.segments.slice(i);
        // Chạy dự phòng theo lô nhỏ (tối đa 2 đoạn cùng lúc) để tránh bị giới hạn tần suất / trả về HTML CAPTCHA
        for (let b = 0; b < remaining.length; b += 2) {
          const batch = remaining.slice(b, b + 2);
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
              edgeVoice: rSeg.edgeVoice,
              playbackMultiplier: rSeg.playbackMultiplier
            });
          });
        }
        break;
      }

      const provider =
        usedFallbackCount > 0 && usedEdgeCount === 0
          ? ('free-tts-fallback' as const)
          : ('edge-neural' as const);
      const finalVoiceLabel =
        provider === 'free-tts-fallback'
          ? `Free Vietnamese TTS (${plan.voiceLabel.replace(/vi-VN-\w+\s*/, '').replace(/[()]/g, '') || 'Tiêu chuẩn'})`
          : plan.voiceLabel;

      res.status(200).json({
        segments: renderedSegments,
        model: 'edge-neural-tts' as const,
        provider,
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

      let reservedUsd = 0;
      let shouldTrackBudget = true;
      const estimatedUsd = estimateMediaCallCostUsd({
        mediaKind: 'voice',
        model: MODEL_TTS_PRO,
        inputChars: totalChars
      });

      if (!directPhonicTts) {
        const gate = await evaluateModeGateServer({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: 'voice',
          requestedTtsModel: MODEL_TTS_PRO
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
        const response = await generateTtsWithRetry((ai) =>
          ai.models.generateContent({
            model: MODEL_TTS_PRO,
            contents: [
              {
                role: 'user',
                parts: dualData.turns.map((turn) => {
                  const speaker = turn.speakerKey === 'A' ? dualData.speakerA : dualData.speakerB;
                  return {
                    text: `${speaker.name}: ${turn.text}`,
                    speechMetadata: {
                      speaker: speaker.name,
                      ...(speaker.style ? { style: speaker.style } : {})
                    }
                  } as unknown as { text: string };
                })
              }
            ],
            config: {
              responseModalities: [Modality.AUDIO],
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
          })
        );

        const inlineAudio =
          response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
            ?.data || '';
        if (!inlineAudio) {
          throw new Error('Gemini 3.8 Flash TTS không trả về dữ liệu âm thanh đối thoại.');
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
          modelUsed: MODEL_TTS_PRO,
          voicePreset: `${dualData.speakerA.name} (${dualData.speakerA.voicePreset}) & ${dualData.speakerB.name} (${dualData.speakerB.voicePreset})`,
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
        const cleanMsg =
          err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : 'Lỗi tạo giọng đọc đối thoại TTS.';
        res.status(502).json({
          error: `Lỗi tạo giọng đọc đối thoại TTS: ${cleanMsg}. Bạn có thể chuyển sang engine Miễn phí Edge Neural VI ($0).`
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
    const requestedModel =
      body.model === MODEL_TTS_PRO
        ? MODEL_TTS_PRO
        : body.model === MODEL_TTS_LITE
          ? MODEL_TTS_LITE
          : directPhonicTts
            ? MODEL_TTS_PRO
            : MODEL_TTS_LITE;

    if (!rawScriptVi) {
      res.status(400).json({ error: 'Thiếu nội dung kịch bản tiếng Việt (textVi).' });
      return;
    }

    let effectiveTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' = requestedModel;
    let shouldTrackBudget = true;
    let reservedUsd = 0;

    if (!directPhonicTts) {
      const gate = await evaluateModeGateServer({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'voice',
        requestedTtsModel: requestedModel
      });

      if (!gate.allowed) {
        res.status(gate.httpStatus).json({
          error: gate.reasonVi,
          errorCode: gate.errorCode,
          productionMode: gate.productionMode
        });
        return;
      }
      effectiveTtsModel = gate.effectiveTtsModel;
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

      for (const chunkText of chunks) {
        const response = await generateTtsWithRetry((ai) =>
          ai.models.generateContent({
            model: effectiveTtsModel,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: chunkText,
                    ...(speakingStyle ? { speechMetadata: { style: speakingStyle } } : {})
                  } as unknown as { text: string }
                ]
              }
            ],
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: voicePreset
                  }
                }
              }
            }
          })
        );

        const inlineAudio =
          response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
            ?.data || '';
        if (!inlineAudio) {
          throw new Error('Gemini TTS không trả về dữ liệu âm thanh PCM/WAV.');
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
      const cleanMsg =
        err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : 'Lỗi tạo giọng đọc TTS.';
      res.status(502).json({
        error: `Lỗi tạo giọng đọc TTS: ${cleanMsg}. Bạn có thể chuyển sang engine Miễn phí Edge Neural VI ($0) hoặc tải file thu âm sẵn có.`
      });
    }
  });

  // 5. Tạo Nhạc nền không lời (`lyria-3-clip-preview`)
  router.post('/media/music', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const promptEn = String(
      body.promptEn || 'Modern clean instrumental background music, no vocals'
    ).trim();

    if (!channelId) {
      res.status(400).json({ error: 'Thiếu channelId.' });
      return;
    }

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

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'music',
      model: MODEL_MUSIC_LYRIA
    });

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

    try {
      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_MUSIC_LYRIA,
        contents: `${promptEn}. Instrumental only, no vocals, no lyrics.`,
        config: {
          responseModalities: [Modality.AUDIO]
        }
      });

      const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part?.inlineData?.data) {
        throw new Error('Lyria API không trả về dữ liệu âm thanh.');
      }

      const mimeType = part.inlineData.mimeType || 'audio/wav';
      const ledger = await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'music',
        reservedUsd: reservation.reservedUsd,
        actualUsd: estimatedUsd
      });

      res.status(200).json({
        slotKey: 'background_music',
        modelUsed: MODEL_MUSIC_LYRIA,
        mimeType,
        dataUrl: `data:${mimeType};base64,${part.inlineData.data}`,
        estimatedCostUsd: estimatedUsd,
        channelLedger: ledger
      });
    } catch (err) {
      await releaseBudgetTransactional({
        ownerId: uid,
        channelId,
        reservedUsd: reservation.reservedUsd
      });
      res.status(502).json({
        error:
          err instanceof Error
            ? `Lỗi gọi Lyria Music API: ${err.message}. Bạn có thể tạo nhạc miễn phí trên Gemini Web (Google AI Pro) rồi kéo thả vào ứng dụng.`
            : 'Lỗi gọi Lyria Music API.'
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

    const nowIso = new Date().toISOString();
    const jobId = `vjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const ai = getGenAiClient() as unknown as {
        interactions?: {
          create: (cfg: Record<string, unknown>) => Promise<{
            id?: string;
            status?: string;
            outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
          }>;
        };
      };

      let interactionId: string | null = null;
      let initialStatus: MediaGenerationJob['status'] = 'running';
      let inlineDataUrl: string | null = null;

      if (ai.interactions?.create) {
        const interaction = await ai.interactions.create({
          model: MODEL_VIDEO_OMNI,
          input: [{ type: 'text', text: promptEn }],
          response_modalities: ['video'],
          background: true,
          store: true,
          generation_config: {
            aspect_ratio: aspectRatio === '16:9' ? '16:9' : '9:16',
            resolution: gate.effectiveResolution,
            duration_seconds: gate.effectiveDurationSec
          }
        });
        interactionId = interaction.id || null;
        const vidOut = interaction.outputs?.find((o) => o.type === 'video' && o.data);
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
        const ai = getGenAiClient() as unknown as {
          interactions?: {
            get: (id: string) => Promise<{
              status?: string;
              error?: { message?: string };
              outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
            }>;
          };
        };

        if (ai.interactions?.get) {
          const remote = await ai.interactions.get(job.interactionId);
          const remoteStatus = String(remote.status || '').toLowerCase();
          if (remoteStatus === 'completed' || remoteStatus === 'succeeded') {
            const vidOut = remote.outputs?.find((o) => o.type === 'video' && o.data);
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
