import { Router, Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Modality } from '@google/genai';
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
  buildWavHeader,
  concatenateGeminiWavBuffers,
  measureWavDurationFromBytes
} from '../utils/manifestAndSrtBuilder';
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

function getGenAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ.');
    (err as Error & { code?: string }).code = 'MISSING_API_KEY';
    throw err;
  }
  return new GoogleGenAI({ apiKey });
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

  // 3. Tạo Ảnh nền không chữ qua Gemini API (`gemini-nano-banana-2.1`) - có kiểm tra `modeGate` + `budgetLedger`
  router.post('/media/image', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const slotKey = String(body.slotKey || 'cover_image').trim();
    const sceneNumber = typeof body.sceneNumber === 'number' ? body.sceneNumber : null;
    const aspectRatio = String(body.aspectRatio || '9:16') as '9:16' | '16:9' | '1:1' | '4:5';
    const rawPrompt = String(body.promptEn || '').trim();

    if (!channelId || !rawPrompt) {
      res.status(400).json({ error: 'Thiếu channelId hoặc promptEn.' });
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
      imageTier: '1K'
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
            aspectRatio: aspectRatio === '4:5' ? '3:4' : aspectRatio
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
        modelUsed: MODEL_IMAGE_GEN,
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
            ? `Lỗi gọi Gemini Image API: ${err.message}. Bạn có thể dùng nút "Sao chép Prompt" để tạo miễn phí trên Gemini Web / Google Whisk (Google AI Pro).`
            : 'Lỗi gọi Gemini Image API.'
      });
    }
  });

  // 4. Tạo Giọng đọc tiếng Việt (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`) + nối WAV + đo thời lượng thật
  router.post('/media/tts', requireAuth, async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const uid = authReq.user?.uid || '';
    const body = (req.body || {}) as Record<string, unknown>;
    const channelId = String(body.channelId || '').trim();
    const itemId = String(body.itemId || 'channel_item').trim();
    const rawScriptVi = String(body.textVi || '').trim();
    const voicePreset = String(body.voicePreset || 'Kore').trim();
    const speakingStyle = String(
      body.speakingStylePrompt || 'Đọc rõ ràng, tự nhiên, truyền cảm'
    ).trim();
    const requestedModel =
      body.model === MODEL_TTS_PRO ? MODEL_TTS_PRO : MODEL_TTS_LITE;

    if (!channelId || !rawScriptVi) {
      res.status(400).json({ error: 'Thiếu channelId hoặc nội dung kịch bản tiếng Việt (textVi).' });
      return;
    }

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

    const cleanScript = sanitizeScriptForTts(rawScriptVi);
    const chunks = chunkTextForTts(cleanScript, 1200);
    if (chunks.length === 0) {
      res.status(400).json({ error: 'Kịch bản sau khi lọc ghi chú đạo diễn bị rỗng.' });
      return;
    }

    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: 'voice',
      model: gate.effectiveTtsModel,
      inputChars: cleanScript.length
    });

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

    try {
      const ai = getGenAiClient();
      const wavBuffers: Uint8Array[] = [];

      for (const chunkText of chunks) {
        const ttsPrompt = `${speakingStyle}: ${chunkText}`;
        const response = await ai.models.generateContent({
          model: gate.effectiveTtsModel,
          contents: [{ parts: [{ text: ttsPrompt }] }],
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
        });

        const inlineAudio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || '';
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

      const ledger = await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: 'voice',
        reservedUsd: reservation.reservedUsd,
        actualUsd: estimatedUsd
      });

      res.status(200).json({
        slotKey: 'master_voiceover',
        modelUsed: gate.effectiveTtsModel,
        voicePreset,
        chunksCount: chunks.length,
        durationSec: combined.durationSec,
        sampleRate: combined.sampleRate,
        mimeType: 'audio/wav',
        dataUrl: `data:audio/wav;base64,${base64Wav}`,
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
            ? `Lỗi tạo giọng đọc TTS: ${err.message}. Bạn có thể tải file thu âm .wav/.mp3 sẵn có vào ô Kéo thả.`
            : 'Lỗi tạo giọng đọc TTS.'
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
