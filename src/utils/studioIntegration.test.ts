import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  TEXT_NEGATIVE_GUARD,
  VIDEO_NEGATIVE_GUARD,
  buildCleanFrameJsonFromChannelOutputs,
  buildCleanPrompt,
  formatAllCleanPromptsForCopy,
  formatAllVideoPromptsForCopy,
  getPixelDimensions,
  mapCleanFrameToChannelSlotKey,
  normalizeAspectRatio,
  parseStoryboardJson,
  sanitizeBasePrompt,
  syncImageAndVideoStoryboards
} from './cleanFrameStoryboard';
import {
  analyzeScript,
  buildPhonicPayloadsFromChannelOutputs,
  deriveBgmSynthProfile,
  encodePcmToWavBytes,
  escapeXmlForSsml,
  estimateWavDurationSeconds,
  formatEdgeRatePercent,
  formatTimeClock,
  mapVoicePresetToEdgeVoice,
  parseBgmJsonPayload,
  parseTtsJsonPayload,
  planEdgeTtsSegments,
  resampleMonoPcm,
  serializeBgmJsonPayload,
  serializeTtsJsonPayload,
  splitTextForFreeTts,
  stitchMonoPcmSegments,
  stripVocalCues,
  validateTtsRequest
} from './phonicStudioEngine';
import {
  groupNavigationTabsBySection,
  resolveMediaAdvancedPanelDefaultOpen,
  resolveMediaStudioSubTabVisibility,
  resolveProductionDrawerStepAccess,
  resolveResponsiveViewportProfile,
  resolveSecondaryDisclosureDefaultOpen
} from './contextBuilder';
import { attachMediaAndBudgetRoutes } from '../server/mediaHandler';
import {
  CHANNEL_STUDIO_API_HEADER,
  extractHtmlTitle,
  isAuthRedirectResponse,
  looksLikeHtmlBuffer,
  looksLikeHtmlPayload,
  parseJsonTextSafe,
  readResponseJsonSafe,
  shouldRetryProxyInterceptedResponse
} from './safeHttpJson';

// ============================================================================
// S1: CleanFrame Studio Storyboard, Prompt Sanitizer & Channel Studio Bridge
// ============================================================================

test('S1.1 — CleanFrame aspect ratio normalization, prompt sanitizer & negative guard', () => {
  assert.equal(normalizeAspectRatio('4:5'), '3:4');
  assert.equal(normalizeAspectRatio('16:9'), '16:9');
  assert.equal(normalizeAspectRatio(undefined, 'Render vertical 9:16 video'), '9:16');
  assert.equal(normalizeAspectRatio('unknown'), '9:16');

  const cleaned = sanitizeBasePrompt(
    'Cozy coffee bar, clean background space for text overlay, warm daylight'
  );
  assert.equal(cleaned, 'Cozy coffee bar, warm daylight');

  const fullPrompt = buildCleanPrompt(
    {
      visual_style_guide: 'Minimalist editorial photography, soft golden light',
      character_consistency_notes: 'Vietnamese barista in olive apron'
    },
    'Wide shot pouring pour-over coffee, clean background space for text overlay,'
  );
  assert.ok(fullPrompt.includes('Wide shot pouring pour-over coffee'));
  assert.ok(fullPrompt.includes('Visual Style: Minimalist editorial photography'));
  assert.ok(fullPrompt.includes('Subject & Lighting Consistency: Vietnamese barista'));
  assert.ok(fullPrompt.includes(TEXT_NEGATIVE_GUARD));
  assert.equal(fullPrompt.toLowerCase().includes('text overlay,'), false);

  const dims = getPixelDimensions('9:16', '2K');
  assert.equal(dims.width, 512);
  assert.equal(dims.height, 896);
});

test('S1.2 — CleanFrame dual JSON sync strips Vietnamese overlay/caption fields & pairs scenes', () => {
  const imageJson = JSON.stringify({
    core: {
      visual_style_guide: 'Clean modern office desk, natural window lighting',
      character_consistency_notes: 'Young creator wearing navy sweater'
    },
    platform: {
      aspect_ratio: '9:16',
      cover_image: {
        base_prompt_en: 'Portrait of creator smiling next to laptop',
        overlay_text_vi: '3 MẸO LÀM VIỆC NHANH GẤP ĐÔI',
        text_position: 'top_safe',
        composition_notes: 'Keep upper third uncluttered'
      },
      scene_images: [
        {
          scene: 1,
          base_prompt_en: 'Close-up hands typing keyboard with tidy desk',
          overlay_text_vi: 'Bước 1: Chuẩn hóa thư mục',
          text_position: 'lower_third',
          visual_goal: 'Hook viewer attention'
        },
        {
          scene: 2,
          base_prompt_en: 'Creator checking minimalist calendar on tablet',
          overlay_text_vi: 'Bước 2: Lập lịch tự động'
        }
      ]
    }
  });

  const videoJson = JSON.stringify({
    platform: {
      voiceover: { voice_preset: 'Puck', estimated_duration_sec: 28 },
      background_music: { bpm: 118, mood: 'Năng động' },
      scene_clips: [
        {
          scene: 1,
          duration_sec: 5,
          camera_movement: 'Slow dolly in',
          motion_prompt_en: 'Hands press shortcut keys smoothly with gentle depth of field',
          spoken_line_vi: 'Đầu tiên hãy gom toàn bộ tài nguyên vào một nơi.',
          on_screen_caption_vi: 'Gom tài nguyên 1 chỗ'
        },
        {
          scene: 2,
          duration_sec: 6,
          camera_movement: 'Smooth pan right',
          motion_prompt_en: 'Creator taps schedule block on tablet screen',
          spoken_line_vi: 'Tiếp theo bạn lên lịch tự động theo ngày.',
          on_screen_caption_vi: 'Lên lịch tự động'
        }
      ]
    }
  });

  const parsedImg = parseStoryboardJson(imageJson);
  assert.equal(parsedImg.ok, true);
  if (!parsedImg.ok) return;
  assert.equal(parsedImg.frames.length, 3);
  assert.equal(parsedImg.frames[0].kind, 'cover');
  assert.equal(mapCleanFrameToChannelSlotKey(parsedImg.frames[0]), 'cover_image');
  assert.equal(mapCleanFrameToChannelSlotKey(parsedImg.frames[1]), 'scene_1_image');
  assert.equal(mapCleanFrameToChannelSlotKey(parsedImg.frames[2]), 'scene_2_image');

  const synced = syncImageAndVideoStoryboards(imageJson, videoJson);
  assert.equal(synced.imageStatus.ok, true);
  assert.equal(synced.videoStatus.ok, true);
  assert.equal(synced.videoStatus.clipCount, 2);
  assert.equal(synced.videoStatus.matchedCount, 2);
  assert.equal(synced.frames.length, 3);

  // Vietnamese text fields MUST NEVER leak into clean prompts
  for (const frame of synced.frames) {
    assert.equal(frame.cleanPrompt.includes('3 MẸO'), false);
    assert.equal(frame.cleanPrompt.includes('Bước 1'), false);
    assert.ok(frame.cleanPrompt.includes(TEXT_NEGATIVE_GUARD));
    if (frame.videoPrompt) {
      assert.equal(frame.videoPrompt.cleanMotionPrompt.includes('Gom tài nguyên'), false);
      assert.equal(frame.videoPrompt.cleanMotionPrompt.includes('Đầu tiên hãy'), false);
      assert.ok(frame.videoPrompt.cleanMotionPrompt.includes(VIDEO_NEGATIVE_GUARD));
      assert.ok(frame.videoPrompt.excludedFields.some((f) => f.key === 'spoken_line_vi'));
      assert.ok(frame.videoPrompt.excludedFields.some((f) => f.key === 'on_screen_caption_vi'));
    }
  }

  const allImgCopy = formatAllCleanPromptsForCopy(synced.frames, synced.aspectRatio);
  const allVidCopy = formatAllVideoPromptsForCopy(synced.frames, synced.aspectRatio);
  assert.ok(allImgCopy.includes('[1. Ảnh bìa (Cover) | Aspect Ratio: 9:16]'));
  assert.ok(allVidCopy.includes('[1. Cảnh 1 Video Motion | Aspect Ratio: 9:16 | Duration: 5s]'));
});

test('S1.3 — Channel Studio auto-bridge builds CleanFrame JSON directly from Agent 6a & 6b outputs', () => {
  const { rawImageJson, rawVideoJson } = buildCleanFrameJsonFromChannelOutputs(
    {
      result: {
        core: { visual_style_guide: 'Warm cinema grade' },
        platform: {
          aspect_ratio: '9:16',
          cover_image: {
            base_prompt_en: 'Hero cover shot of artisan teapot',
            overlay_text_vi: 'BÍ QUYẾT PHA TRÀ'
          },
          scene_images: [
            {
              scene: 1,
              base_prompt_en: 'Steam rising from ceramic cup'
            }
          ]
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    },
    {
      result: {
        core: { pacing_plan: 'Fast 3-second hook' },
        platform: {
          scene_clips: [
            {
              scene: 1,
              duration_sec: 4,
              camera_movement: 'Macro push in',
              motion_prompt_en: 'Delicate steam curling upward in warm rim light',
              spoken_line_vi: 'Nhiệt độ nước quyết định hương trà.'
            }
          ]
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    }
  );

  assert.ok(rawImageJson.length > 0);
  assert.ok(rawVideoJson.length > 0);
  const synced = syncImageAndVideoStoryboards(rawImageJson, rawVideoJson);
  assert.equal(synced.frames.length, 2);
  assert.equal(synced.videoStatus.matchedCount, 1);
  assert.equal(synced.frames[1].videoPrompt?.durationSec, 4);
});

// ============================================================================
// S2: Phonic Studio TTS, BGM Synth Profiles, WAV Encoding & Channel Bridge
// ============================================================================

test('S2.1 — Phonic Studio JSON parsers handle flat & nested Channel Studio payloads', () => {
  const nestedTts = JSON.stringify({
    platform: {
      voiceover: {
        voice_preset: 'Kore',
        speaking_style_prompt: 'Ấm áp, rõ chữ',
        clean_text_vi: 'Xin chào các bạn đã quay trở lại với kênh hôm nay.',
        estimated_duration_sec: 15
      }
    }
  });
  const parsedTts = parseTtsJsonPayload(nestedTts);
  assert.equal(parsedTts.ok, true);
  if (!parsedTts.ok) return;
  assert.equal(parsedTts.payload.voice_preset, 'Kore');
  assert.equal(parsedTts.payload.estimated_duration_sec, 15);
  assert.ok(serializeTtsJsonPayload(parsedTts.payload).includes('"voice_preset": "Kore"'));

  const nestedBgm = JSON.stringify({
    platform: {
      background_music: {
        lyria_prompt_en: 'Upbeat lo-fi hip hop with light synth melodies, instrumental only',
        bpm: 112,
        mood: 'Tích cực',
        ducking_gain: 0.2
      }
    }
  });
  const parsedBgm = parseBgmJsonPayload(nestedBgm);
  assert.equal(parsedBgm.ok, true);
  if (!parsedBgm.ok) return;
  assert.equal(parsedBgm.payload.bpm, 112);
  assert.equal(parsedBgm.payload.ducking_gain, 0.2);
  assert.ok(serializeBgmJsonPayload(parsedBgm.payload).includes('"bpm": 112'));

  assert.equal(deriveBgmSynthProfile(parsedBgm.payload).groove, 'lofi-corporate');
  assert.equal(
    deriveBgmSynthProfile({
      lyria_prompt_en: 'Calm ambient piano pad',
      bpm: 72,
      mood: 'Thư giãn',
      ducking_gain: 0.15
    }).groove,
    'ambient-pad'
  );
  assert.equal(
    deriveBgmSynthProfile({
      lyria_prompt_en: 'Energetic synthwave pulse',
      bpm: 128,
      mood: 'Mạnh mẽ',
      ducking_gain: 0.2
    }).groove,
    'driving-synth'
  );
});

test('S2.2 — Phonic Studio script metrics, vocal cues, Edge TTS segment planner & WAV encoder', () => {
  assert.equal(stripVocalCues('Xin chào <breath> cả nhà |mhm| hôm nay nhé!'), 'Xin chào cả nhà hôm nay nhé!');
  assert.equal(formatTimeClock(65), '01:05');
  assert.equal(escapeXmlForSsml('A & B < C "ok"'), 'A &amp; B &lt; C &quot;ok&quot;');
  assert.equal(formatEdgeRatePercent(80), '+50%');
  assert.equal(formatEdgeRatePercent(-50), '-35%');
  assert.equal(mapVoicePresetToEdgeVoice('Kore').edgeVoice, 'vi-VN-HoaiMyNeural');
  assert.equal(mapVoicePresetToEdgeVoice('Puck').edgeVoice, 'vi-VN-NamMinhNeural');

  const sampleText =
    'Bạn đang mất hàng giờ đồng hồ để xuất file qua lại giữa nhiều ứng dụng? ' +
    'Từ hôm nay mọi thứ đã được gom gọn trực tiếp trong Channel Studio. ' +
    'Chỉ cần một cú bấm chuột để tạo ảnh sạch không chữ, giọng đọc tự nhiên và nhạc nền chuẩn nhịp.';

  const metrics = analyzeScript(sampleText, 18);
  assert.ok(metrics.wordCount > 30);
  assert.equal(metrics.sentenceCount, 3);
  assert.ok(metrics.targetWpm > 0);

  // Single-speaker dynamic split (urgent opening + confident body)
  const singlePlan = planEdgeTtsSegments({
    mode: 'single',
    voicePreset: 'Puck',
    speakingStylePrompt: 'Giọng nam trẻ trung, hối hả đoạn đầu và tự tin chuyên nghiệp ở phần hướng dẫn',
    text: sampleText,
    estimatedDurationSec: 18
  });
  assert.ok(singlePlan.segments.length >= 2);
  assert.equal(singlePlan.segments[0].segmentRole, 'opening');
  assert.ok(singlePlan.segments.some((s) => s.segmentRole === 'body'));
  assert.ok(singlePlan.appliedRatesSummary.includes('Mở đầu'));

  // Dual-speaker planning
  const dualPlan = planEdgeTtsSegments({
    mode: 'dual',
    speakerA: { name: 'Minh', voicePreset: 'Puck', style: 'Năng động' },
    speakerB: { name: 'Linh', voicePreset: 'Kore', style: 'Ấm áp, chậm rãi' },
    turns: [
      { speakerKey: 'A', text: 'Chào Linh, hôm nay có mẹo gì mới?' },
      { speakerKey: 'B', text: '|mhm| Mình vừa tích hợp xong bộ giọng đọc miễn phí.' }
    ]
  });
  assert.equal(dualPlan.segments.length, 2);
  assert.equal(dualPlan.segments[0].edgeVoice, 'vi-VN-NamMinhNeural');
  assert.equal(dualPlan.segments[1].edgeVoice, 'vi-VN-HoaiMyNeural');
  assert.equal(dualPlan.segments[1].rawText.includes('|mhm|'), false);

  // Long text chunking respects maxChars limit
  const longText = Array.from({ length: 40 }, (_, i) => `Câu thứ ${i + 1} rất hữu ích cho video ngắn.`).join(' ');
  const chunks = splitTextForFreeTts(longText, 120);
  assert.ok(chunks.length > 5);
  assert.ok(chunks.every((c) => c.length <= 120));

  // WAV encoding + resampling + stitching + duration estimation
  const toneA = new Float32Array(2400).fill(0.25); // 0.1s at 24kHz
  const toneB = new Float32Array(2400).fill(-0.25); // 0.1s at 24kHz
  const resampled = resampleMonoPcm(toneA, 48000, 24000);
  assert.equal(resampled.length, 1200);
  const stitched = stitchMonoPcmSegments(
    [
      { samples: toneA, pauseAfterMs: 100 },
      { samples: toneB, pauseAfterMs: 0 }
    ],
    24000
  );
  assert.equal(stitched.length, 7200); // 0.3s
  const wavBytes = encodePcmToWavBytes(stitched, 24000);
  assert.equal(wavBytes.byteLength, 44 + 7200 * 2);
  assert.equal(estimateWavDurationSeconds(wavBytes), 0.3);
});

test('S2.3 — Phonic Studio request validation & Channel Studio auto-bridge', () => {
  const emptyFail = validateTtsRequest({
    mode: 'single',
    voicePreset: 'Puck',
    speakingStylePrompt: '',
    text: '   '
  });
  assert.equal(emptyFail.ok, false);

  const sameNameFail = validateTtsRequest({
    mode: 'dual',
    speakerA: { name: 'Minh', voicePreset: 'Puck', style: '' },
    speakerB: { name: 'minh', voicePreset: 'Kore', style: '' },
    turns: [{ speakerKey: 'A', text: 'Xin chào' }]
  });
  assert.equal(sameNameFail.ok, false);

  const validDual = validateTtsRequest({
    mode: 'dual',
    speakerA: { name: 'Minh', voicePreset: 'Puck', style: 'Nhanh' },
    speakerB: { name: 'Linh', voicePreset: 'Kore', style: 'Chậm' },
    turns: [{ speakerKey: 'A', text: 'Xin chào cả nhà' }]
  });
  assert.equal(validDual.ok, true);

  const bridged = buildPhonicPayloadsFromChannelOutputs(
    {
      result: {
        core: {},
        platform: {
          voiceover: {
            voice_preset: 'Zephyr',
            speaking_style_prompt: 'Tươi sáng, thân thiện',
            clean_text_vi: 'Đây là lời thoại tự động từ Agent 6b.',
            estimated_duration_sec: 22
          },
          background_music: {
            lyria_prompt_en: 'Warm acoustic pop instrumental',
            bpm: 108,
            mood: 'Tươi sáng',
            ducking_gain: 0.16
          }
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    },
    null
  );
  assert.equal(bridged.hasLiveVoiceScript, true);
  assert.equal(bridged.hasLiveBgmPrompt, true);
  assert.equal(bridged.voicePayload.voice_preset, 'Zephyr');
  assert.equal(bridged.bgmPayload.bpm, 108);
});

// ============================================================================
// S3: Express Media Router Validation Integration (CleanFrame & Phonic Endpoints)
// ============================================================================

test('S3 — Express media router validates /api/media/tts-free, dual /api/media/tts & free-horde /api/media/image', async () => {
  const app = express();
  app.use(express.json());
  const apiRouter = express.Router();

  attachMediaAndBudgetRoutes({
    router: apiRouter,
    requireAuth: (req, _res, next) => {
      (req as express.Request & { user?: { uid: string; email: string } }).user = {
        uid: 'test_uid_integration',
        email: 'tester@example.com'
      };
      next();
    }
  });
  app.use('/api', apiRouter);

  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /api/media/tts-free rejects empty script with 400
    const resFreeEmpty = await fetch(`${baseUrl}/api/media/tts-free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'single',
        voicePreset: 'Puck',
        speakingStylePrompt: '',
        text: ''
      })
    });
    assert.equal(resFreeEmpty.status, 400);

    // 2. /api/media/tts dual-speaker rejects identical speaker names with 400
    const resDualSame = await fetch(`${baseUrl}/api/media/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channelId: 'ch_test',
        mode: 'dual',
        speakerA: { name: 'An', voicePreset: 'Puck', style: '' },
        speakerB: { name: 'an', voicePreset: 'Kore', style: '' },
        turns: [{ speakerKey: 'A', text: 'Xin chào' }]
      })
    });
    assert.equal(resDualSame.status, 400);

    // 3. /api/media/image with provider free-horde rejects missing promptEn with 400
    const resHordeMissing = await fetch(`${baseUrl}/api/media/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channelId: 'ch_test',
        provider: 'free-horde',
        promptEn: ''
      })
    });
    assert.equal(resHordeMissing.status, 400);

    // 4. Standard /api/media/tts (non-Phonic) respects manual_all modeGate (403)
    const resManualGate = await fetch(`${baseUrl}/api/media/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channelId: 'ch_manual_default_s3',
        textVi: 'Xin chào kiểm thử'
      })
    });
    assert.equal(resManualGate.status, 403);
    const manualBody = (await resManualGate.json()) as { errorCode?: string };
    assert.equal(manualBody.errorCode, 'MANUAL_MODE_ONLY');

    // 5. Direct Phonic Studio Gemini TTS is NEVER blocked by manual_all 403 modeGate
    const resDirectPhonic = await fetch(`${baseUrl}/api/media/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channelId: 'ch_manual_default_s3',
        source: 'phonic_studio',
        directPhonicTts: true,
        textVi: 'Xin chào <breath> kiểm thử Phonic Studio',
        voicePreset: 'Kore',
        model: 'gemini-3.8-flash-tts'
      })
    });
    assert.notEqual(resDirectPhonic.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// S4: MediaStudioWorkspace Sub-Tab Visibility for CleanFrame & Phonic Tabs
// ============================================================================

test('S4 — resolveMediaStudioSubTabVisibility exposes cleanframe_studio and phonic_studio cleanly', () => {
  const cf = resolveMediaStudioSubTabVisibility({
    subTab: 'cleanframe_studio',
    activeAgentId: 'image_gen'
  });
  assert.equal(cf.showCleanFrameSection, true);
  assert.equal(cf.showPhonicSection, false);
  assert.equal(cf.showPromptPackSection, false);
  assert.equal(cf.showDriveHierarchySection, false);

  const ph = resolveMediaStudioSubTabVisibility({
    subTab: 'phonic_studio',
    activeAgentId: 'video_gen'
  });
  assert.equal(ph.showPhonicSection, true);
  assert.equal(ph.showCleanFrameSection, false);
  assert.equal(ph.showPromptPackSection, false);

  const slots = resolveMediaStudioSubTabVisibility({
    subTab: 'slots_prompts',
    activeAgentId: 'image_gen'
  });
  assert.equal(slots.showPromptPackSection, true);
  assert.equal(Boolean(slots.showCleanFrameSection), false);
  assert.equal(Boolean(slots.showPhonicSection), false);

  // Nội dung Ảnh / không hỗ trợ video (allowVideoRender: false):
  // - Bước 6a (image_gen): vẫn giữ Canvas Tiếng Việt, ẩn hoàn toàn Phonic Studio
  const imgCompact = resolveMediaStudioSubTabVisibility({
    subTab: 'compact_all',
    activeAgentId: 'image_gen',
    allowVideoRender: false
  });
  assert.equal(imgCompact.showPhonicSubTab, false);
  assert.equal(imgCompact.showPhonicSection, false);
  assert.equal(imgCompact.showCanvasOrTimelineSubTab, true);
  assert.equal(imgCompact.showCanvasOrTimelineSection, true);

  // - Nếu state cũ đang trỏ vào phonic_studio ở bài ảnh -> tự lùi về compact_all & ẩn Phonic
  const imgStalePhonic = resolveMediaStudioSubTabVisibility({
    subTab: 'phonic_studio',
    activeAgentId: 'image_gen',
    allowVideoRender: false
  });
  assert.equal(imgStalePhonic.subTab, 'compact_all');
  assert.equal(imgStalePhonic.showPhonicSection, false);
  assert.equal(imgStalePhonic.showPhonicSubTab, false);

  // - Bước 7b (post_publisher) ở bài ảnh: ẩn hoàn toàn Multi-Track Timeline Previewer & Phonic Studio
  const imgPublisherCompact = resolveMediaStudioSubTabVisibility({
    subTab: 'compact_all',
    activeAgentId: 'post_publisher',
    allowVideoRender: false
  });
  assert.equal(imgPublisherCompact.showCanvasOrTimelineSubTab, false);
  assert.equal(imgPublisherCompact.showCanvasOrTimelineSection, false);
  assert.equal(imgPublisherCompact.showPhonicSubTab, false);
  assert.equal(imgPublisherCompact.showPhonicSection, false);

  const imgPublisherStaleTimeline = resolveMediaStudioSubTabVisibility({
    subTab: 'studio_canvas_timeline',
    activeAgentId: 'post_publisher',
    allowVideoRender: false
  });
  assert.equal(imgPublisherStaleTimeline.subTab, 'compact_all');
  assert.equal(imgPublisherStaleTimeline.showCanvasOrTimelineSection, false);

  // - Nội dung Video ở bước 7b (post_publisher) vẫn hiển thị đầy đủ Timeline & Phonic Studio
  const vidPublisher = resolveMediaStudioSubTabVisibility({
    subTab: 'compact_all',
    activeAgentId: 'post_publisher',
    allowVideoRender: true
  });
  assert.equal(vidPublisher.showCanvasOrTimelineSubTab, true);
  assert.equal(vidPublisher.showCanvasOrTimelineSection, true);
  assert.equal(vidPublisher.showPhonicSubTab, true);
});

// ============================================================================
// S5: Safe HTTP JSON Parser & HTML Proxy/Error Resilience
// ============================================================================

test('S5.1 — parseJsonTextSafe handles HTML error pages without raw SyntaxError', () => {
  const html502 = '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>';
  assert.equal(looksLikeHtmlPayload(html502), true);
  assert.equal(extractHtmlTitle(html502), '502 Bad Gateway');

  const res502 = parseJsonTextSafe(html502, 502, {
    serviceLabel: 'AI Horde',
    contentType: 'text/html; charset=utf-8'
  });
  assert.equal(res502.ok, false);
  if (res502.ok) return;
  assert.equal(res502.isHtml, true);
  assert.equal(res502.isTransient, true);
  assert.equal(res502.status, 502);
  assert.ok(res502.error.includes('AI Horde'));
  assert.ok(res502.error.includes('502'));
  assert.ok(res502.error.includes('502 Bad Gateway'));
  assert.equal(res502.error.includes("Unexpected token '<'"), false);

  const res401 = parseJsonTextSafe('<html><head></head><body>Unauthorized</body></html>', 401);
  assert.equal(res401.ok, false);
  if (!res401.ok) {
    assert.equal(res401.isHtml, true);
    assert.equal(res401.isTransient, false);
    assert.ok(res401.error.includes('401'));
  }

  const res404 = parseJsonTextSafe('<!DOCTYPE html><html><body>Not Found</body></html>', 404);
  assert.equal(res404.ok, false);
  if (!res404.ok) {
    assert.equal(res404.isHtml, true);
    assert.ok(res404.error.includes('404'));
  }

  const res413 = parseJsonTextSafe('<html><title>413 Request Entity Too Large</title></html>', 413);
  assert.equal(res413.ok, false);
  if (!res413.ok) {
    assert.ok(res413.error.includes('413'));
  }

  const res429 = parseJsonTextSafe('<html><head><title>Too Many Requests</title></head></html>', 429);
  assert.equal(res429.ok, false);
  if (!res429.ok) {
    assert.equal(res429.isTransient, true);
    assert.ok(res429.error.includes('429'));
  }

  const resEmpty200 = parseJsonTextSafe('   ', 200);
  assert.equal(resEmpty200.ok, true);

  const resEmpty503 = parseJsonTextSafe('', 503);
  assert.equal(resEmpty503.ok, false);
  if (!resEmpty503.ok) {
    assert.equal(resEmpty503.isTransient, true);
    assert.equal(resEmpty503.isHtml, false);
  }

  const resValid = parseJsonTextSafe<{ ok: boolean; count: number }>('{"ok":true,"count":3}', 200);
  assert.equal(resValid.ok, true);
  if (resValid.ok) {
    assert.equal(resValid.data.ok, true);
    assert.equal(resValid.data.count, 3);
  }
});

test('S5.2 — looksLikeHtmlBuffer & readResponseJsonSafe distinguish HTML from binary/JSON', async () => {
  const htmlBytes = new TextEncoder().encode('<html><head><title>Blocked</title></head><body>403</body></html>');
  const mp3Bytes = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x00, 0x0f, 0xf0, 0x00]);
  assert.equal(looksLikeHtmlBuffer(htmlBytes, 'audio/mpeg'), true);
  assert.equal(looksLikeHtmlBuffer(mp3Bytes, 'audio/mpeg'), false);
  assert.equal(looksLikeHtmlBuffer(mp3Bytes, 'text/html'), true);

  const htmlRes = new Response('<html><head><title>504 Gateway Timeout</title></head></html>', {
    status: 504,
    headers: { 'content-type': 'text/html' }
  });
  const parsedHtmlRes = await readResponseJsonSafe(htmlRes, 'Edge TTS');
  assert.equal(parsedHtmlRes.ok, false);
  if (!parsedHtmlRes.ok) {
    assert.equal(parsedHtmlRes.isHtml, true);
    assert.equal(parsedHtmlRes.isTransient, true);
    assert.ok(parsedHtmlRes.error.includes('504'));
  }

  const jsonRes = new Response(JSON.stringify({ done: true, imageUrl: 'data:image/webp;base64,AAA' }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
  const parsedJsonRes = await readResponseJsonSafe<{ done: boolean; imageUrl: string }>(jsonRes, 'AI Horde');
  assert.equal(parsedJsonRes.ok, true);
  if (parsedJsonRes.ok) {
    assert.equal(parsedJsonRes.data.done, true);
    assert.equal(parsedJsonRes.data.imageUrl, 'data:image/webp;base64,AAA');
  }
});

test('S5.3 — HTTP 200 proxy HTML interstitial & auth redirect handling never retries real Express API responses', () => {
  // 1. Proxy preview trả về HTML 200 khi server vừa khởi động lại (không có X-Channel-Studio-Api) -> an toàn thử lại 1 lần
  assert.equal(
    shouldRetryProxyInterceptedResponse({
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      redirected: false,
      url: 'https://ais-dev.run.app/api/agent/run'
    }),
    true
  );

  // 2. Proxy trả về 503 HTML (không có X-Channel-Studio-Api) -> an toàn thử lại 1 lần
  assert.equal(
    shouldRetryProxyInterceptedResponse({
      status: 503,
      headers: new Headers({ 'content-type': 'text/html' }),
      redirected: false,
      url: 'https://ais-dev.run.app/api/agent/run'
    }),
    true
  );

  // 3. Phản hồi thật từ Express (có X-Channel-Studio-Api: 1) -> TUYỆT ĐỐI KHÔNG retry để tránh gọi trùng Gemini
  assert.equal(
    shouldRetryProxyInterceptedResponse({
      status: 200,
      headers: new Headers({
        'content-type': 'text/html',
        [CHANNEL_STUDIO_API_HEADER]: '1'
      }),
      redirected: false,
      url: 'https://ais-dev.run.app/api/agent/run'
    }),
    false
  );
  assert.equal(
    shouldRetryProxyInterceptedResponse({
      status: 429,
      headers: new Headers({
        'content-type': 'application/json',
        [CHANNEL_STUDIO_API_HEADER]: '1'
      }),
      redirected: false,
      url: 'https://ais-dev.run.app/api/agent/run'
    }),
    false
  );

  // 4. Chuyển hướng sang trang đăng nhập Google -> KHÔNG retry vô ích, báo thẳng F5
  assert.equal(
    shouldRetryProxyInterceptedResponse({
      status: 200,
      headers: new Headers({ 'content-type': 'text/html' }),
      redirected: true,
      url: 'https://accounts.google.com/v3/signin/identifier'
    }),
    false
  );
  assert.equal(
    isAuthRedirectResponse({
      redirected: true,
      url: 'https://accounts.google.com/ServiceLogin',
      htmlTitle: 'Sign in - Google Accounts'
    }),
    true
  );

  // 5. parseJsonTextSafe giải thích rõ ràng khi gặp HTML HTTP 200 (server vừa khởi động lại)
  const html200 = parseJsonTextSafe(
    '<!doctype html><html><head><title>App Loading</title></head><body>Starting...</body></html>',
    200,
    {
      serviceLabel: 'Máy chủ Agent API',
      contentType: 'text/html; charset=utf-8',
      redirected: false,
      fromChannelStudioApi: false
    }
  );
  assert.equal(html200.ok, false);
  if (!html200.ok) {
    assert.equal(html200.isHtml, true);
    assert.equal(html200.isTransient, true);
    assert.ok(html200.error.includes('HTTP 200 · App Loading'));
    assert.ok(html200.error.includes('F5'));
  }

  // 6. parseJsonTextSafe phân biệt lỗi chuyển hướng đăng nhập (HTTP 200 auth redirect)
  const auth200 = parseJsonTextSafe(
    '<!doctype html><html><head><title>Sign in - Google Accounts</title></head><body>Login</body></html>',
    200,
    {
      serviceLabel: 'Máy chủ Agent API',
      contentType: 'text/html',
      redirected: true,
      responseUrl: 'https://accounts.google.com/ServiceLogin'
    }
  );
  assert.equal(auth200.ok, false);
  if (!auth200.ok) {
    assert.equal(auth200.isHtml, true);
    assert.ok(auth200.error.includes('Phiên truy cập ứng dụng đã hết hạn'));
    assert.ok(auth200.error.includes('F5'));
  }
});

// ============================================================================
// S6: Production Drawer Tab 6b/6c Strict Video Gating
// ============================================================================

test('S6 — resolveProductionDrawerStepAccess strictly blocks tab 6b & 6c on non-video items', () => {
  const allSteps = [
    'script',
    'packaging',
    'production',
    'image_gen',
    'video_gen',
    'video_edit',
    'qa',
    'post_publisher'
  ] as const;

  // Non-video image item with stale video_gen step (e.g. switched from video item or restored from localStorage)
  const imgStale6b = resolveProductionDrawerStepAccess({
    requestedStep: 'video_gen',
    needsVideoGen: false,
    needsImageGen: true,
    allSteps: [...allSteps]
  });
  assert.equal(imgStale6b.effectiveStep, 'image_gen');
  assert.deepEqual(imgStale6b.visibleSteps, ['image_gen']);
  assert.equal(imgStale6b.isStepDisabled('video_gen'), true);
  assert.equal(imgStale6b.isStepDisabled('video_edit'), true);
  assert.equal(imgStale6b.isStepDisabled('image_gen'), false);
  assert.equal(imgStale6b.allowedSteps.includes('video_gen'), false);
  assert.equal(imgStale6b.allowedSteps.includes('video_edit'), false);
  assert.equal(imgStale6b.allowedSteps.length, 6);

  // Non-video text-only item with stale video_edit step redirects to script
  const textStale6c = resolveProductionDrawerStepAccess({
    requestedStep: 'video_edit',
    needsVideoGen: false,
    needsImageGen: false,
    allSteps: [...allSteps]
  });
  assert.equal(textStale6c.effectiveStep, 'script');
  assert.deepEqual(textStale6c.visibleSteps, ['script']);

  // Non-video item in "all" view never renders 6b or 6c
  const imgAllView = resolveProductionDrawerStepAccess({
    requestedStep: 'all',
    needsVideoGen: false,
    needsImageGen: true,
    allSteps: [...allSteps]
  });
  assert.equal(imgAllView.effectiveStep, 'all');
  assert.equal(imgAllView.visibleSteps.length, 6);
  assert.equal(imgAllView.visibleSteps.includes('video_gen'), false);
  assert.equal(imgAllView.visibleSteps.includes('video_edit'), false);

  // Video item allows 6b & 6c normally
  const video6b = resolveProductionDrawerStepAccess({
    requestedStep: 'video_gen',
    needsVideoGen: true,
    needsImageGen: true,
    allSteps: [...allSteps]
  });
  assert.equal(video6b.effectiveStep, 'video_gen');
  assert.deepEqual(video6b.visibleSteps, ['video_gen']);
  assert.equal(video6b.isStepDisabled('video_gen'), false);
  assert.equal(video6b.isStepDisabled('video_edit'), false);
  assert.equal(video6b.allowedSteps.length, 8);
});

// ============================================================================
// S7: Linear Minimal Light Redesign — 3-Cluster Sidebar & Media Disclosure
// ============================================================================

test('S7.1 — groupNavigationTabsBySection organizes all 11 tabs into 3 clear clusters without loss', () => {
  const allTabs = [
    { id: 'overview', label: 'Tổng quan' },
    { id: 'channel_profile', label: 'Hồ sơ kênh' },
    { id: 'pipeline', label: 'Pipeline Kênh' },
    { id: 'calendar', label: 'Lịch nội dung' },
    { id: 'analytics', label: 'Hiệu suất & Đo lường' },
    { id: 'winning', label: 'Kho ý tưởng thắng' },
    { id: 'convert', label: 'Chuyển đổi đa kênh' },
    { id: 'platforms', label: 'Nền tảng' },
    { id: 'agent_settings', label: 'Cài đặt Agent' },
    { id: 'status', label: 'Trạng thái hệ thống' },
    { id: 'backup', label: 'Sao lưu & Khôi phục' }
  ];

  const grouped = groupNavigationTabsBySection(allTabs);
  assert.equal(grouped.length, 3);
  assert.deepEqual(
    grouped.map((g) => g.id),
    ['production', 'channel_data', 'system']
  );
  assert.deepEqual(
    grouped.map((g) => g.label),
    ['Sản xuất', 'Kênh & Dữ liệu', 'Hệ thống']
  );
  assert.deepEqual(
    grouped[0].items.map((i) => i.id),
    ['overview', 'pipeline', 'calendar', 'winning']
  );
  assert.deepEqual(
    grouped[1].items.map((i) => i.id),
    ['channel_profile', 'analytics', 'convert']
  );
  assert.deepEqual(
    grouped[2].items.map((i) => i.id),
    ['platforms', 'agent_settings', 'status', 'backup']
  );

  const totalCount = grouped.reduce((sum, g) => sum + g.items.length, 0);
  assert.equal(totalCount, 11);
});

test('S7.2 — resolveMediaAdvancedPanelDefaultOpen collapses by default and auto-expands on Drive/error/expiry', () => {
  assert.equal(
    resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab: 'compact_all',
      failedSyncCount: 0,
      isSessionExpiringOrExpired: false
    }),
    false
  );
  assert.equal(
    resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab: 'slots_prompts',
      failedSyncCount: 0,
      isSessionExpiringOrExpired: false
    }),
    false
  );
  assert.equal(
    resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab: 'drive_storage',
      failedSyncCount: 0,
      isSessionExpiringOrExpired: false
    }),
    true
  );
  assert.equal(
    resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab: 'compact_all',
      failedSyncCount: 2,
      isSessionExpiringOrExpired: false
    }),
    true
  );
  assert.equal(
    resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab: 'compact_all',
      failedSyncCount: 0,
      isSessionExpiringOrExpired: true
    }),
    true
  );
});

// ============================================================================
// S8: Small-Screen Responsive Profile & Smart Secondary Disclosure Rules
// ============================================================================

test('S8.1 — resolveResponsiveViewportProfile classifies mobile, compact_laptop, and desktop_wide accurately', () => {
  const mobile = resolveResponsiveViewportProfile(390, 844);
  assert.equal(mobile.tier, 'mobile');
  assert.equal(mobile.drawerMode, 'fullscreen');
  assert.equal(mobile.defaultSecondaryBlocksCollapsed, true);
  assert.equal(mobile.defaultStepRailWidth, 'horizontal');
  assert.equal(mobile.promptGridColumns, 1);

  const laptop1024 = resolveResponsiveViewportProfile(1024, 768);
  assert.equal(laptop1024.tier, 'compact_laptop');
  assert.equal(laptop1024.drawerMode, 'compact_split');
  assert.equal(laptop1024.defaultSecondaryBlocksCollapsed, true);
  assert.equal(laptop1024.defaultStepRailWidth, 'slim');
  assert.equal(laptop1024.promptGridColumns, 1);

  const laptopShort = resolveResponsiveViewportProfile(1280, 720);
  assert.equal(laptopShort.tier, 'compact_laptop');
  assert.equal(laptopShort.drawerMode, 'compact_split');
  assert.equal(laptopShort.defaultSecondaryBlocksCollapsed, true);
  assert.equal(laptopShort.defaultStepRailWidth, 'slim');
  assert.equal(laptopShort.promptGridColumns, 2);

  const desktopWide = resolveResponsiveViewportProfile(1440, 900);
  assert.equal(desktopWide.tier, 'desktop_wide');
  assert.equal(desktopWide.drawerMode, 'wide_split');
  assert.equal(desktopWide.defaultSecondaryBlocksCollapsed, false);
  assert.equal(desktopWide.defaultStepRailWidth, 'standard');
  assert.equal(desktopWide.promptGridColumns, 2);
});

test('S8.2 — resolveSecondaryDisclosureDefaultOpen collapses on small screens unless alert or active filters exist', () => {
  assert.equal(
    resolveSecondaryDisclosureDefaultOpen({
      viewportTier: 'mobile',
      hasUrgentAlert: false,
      activeFilterCount: 0
    }),
    false
  );
  assert.equal(
    resolveSecondaryDisclosureDefaultOpen({
      viewportTier: 'mobile',
      hasUrgentAlert: true,
      activeFilterCount: 0
    }),
    true
  );
  assert.equal(
    resolveSecondaryDisclosureDefaultOpen({
      viewportTier: 'compact_laptop',
      hasUrgentAlert: false,
      activeFilterCount: 2
    }),
    true
  );
  assert.equal(
    resolveSecondaryDisclosureDefaultOpen({
      viewportTier: 'desktop_wide',
      hasUrgentAlert: false,
      activeFilterCount: 0
    }),
    true
  );
});


