import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRODUCTION_MODE,
  PRODUCTION_MODES_CONFIG,
  SAFE_ZONES
} from '../config/productionModes.config';
import {
  estimateMediaCallCostUsd,
  isPost2027PriceHike
} from '../config/pricing.config';
import {
  applySeparableBoxBlur3Pass,
  buildPreviewableImageVideoAssets,
  buildPromptPack,
  buildRenderedImageDownloadFileName,
  chunkTextForTts,
  computeCanvasTextOverlayLayout,
  computeCenterCropRect,
  enrichPostPublisherResult,
  ensureNoTextPromptSuffix,
  parseAndValidateAgentJson,
  renderVietnameseCanvasComposition,
  resolveDownloadableCanvasAsset,
  resolveLightboxNavigation,
  resolveMobileNavigationTabs,
  sanitizeScriptForTts,
  shouldShowCompactDriveProgress,
  formatCompactDriveBannerSummaryVi,
  wrapVietnameseText
} from './contextBuilder';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import { getAgentResponseSchema } from '../server/schemas';
import { AgentId } from '../types/domain';
import {
  buildAssemblyManifestJson,
  buildSrtFromSceneTimings,
  buildWavHeader,
  concatenateGeminiWavBuffers,
  formatSrtTimestamp,
  measureWavDurationFromBytes
} from './manifestAndSrtBuilder';
import {
  releaseBudgetTransactional,
  reserveBudgetTransactional,
  resetMemoryLedgersForTest,
  saveChannelBudgetConfigServer,
  settleBudgetTransactional
} from '../server/budgetLedger';
import { evaluateModeGateServer } from '../server/modeGate';
import { runThreeAgentsVerificationSuite } from '../server/threeAgentsTestSuite';

test('U1: Default production mode is manual_all (100% Google AI Pro workflow, $0 Media API)', () => {
  assert.equal(DEFAULT_PRODUCTION_MODE, 'manual_all');
  const manualCfg = PRODUCTION_MODES_CONFIG.manual_all;
  assert.equal(manualCfg.paths.image, 'manual');
  assert.equal(manualCfg.paths.voice, 'manual');
  assert.equal(manualCfg.paths.music, 'manual');
  assert.equal(manualCfg.paths.video, 'manual');
  assert.equal(manualCfg.recommendedForGoogleAiPro, true);
  assert.ok(SAFE_ZONES['9:16'].safeTopPx === 250 && SAFE_ZONES['9:16'].safeBottomPx === 420);
});

test('U2: Prompt Pack builder enforces no-text suffix and maps Google AI Pro tools', () => {
  const p = ensureNoTextPromptSuffix('A cozy Vietnamese coffee shop in morning sunlight');
  assert.ok(p.includes('no text'));
  assert.ok(p.includes('no typography'));

  const pack = buildPromptPack({
    imageGenResult: {
      core: { visual_theme: 'Warm minimal' },
      platform: {
        aspect_ratio: '9:16',
        cover_image: {
          base_prompt_en: 'Vertical portrait of barista pouring coffee',
          overlay_text_vi: '3 SAI LẦM KHI PHA CÀ PHÊ',
          text_position: 'top_safe'
        },
        scene_images: [
          {
            scene: 1,
            base_prompt_en: 'Close-up espresso machine',
            overlay_text_vi: 'Bước 1: Nhiệt độ nước',
            text_position: 'top_safe'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    },
    videoGenResult: {
      core: { production_style: 'Dynamic B-roll' },
      platform: {
        scene_clips: [
          {
            scene: 1,
            duration_sec: 6,
            motion_prompt_en: 'Slow push in on espresso stream',
            on_screen_caption_vi: 'Nhiệt độ chuẩn 92 độ C'
          }
        ],
        voiceover: {
          clean_text_vi: 'Xin chào các bạn yêu cà phê.',
          voice_preset: 'Kore',
          speaking_style_prompt: 'Ấm áp, tự nhiên'
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });

  assert.equal(pack.aspectRatio, '9:16');
  assert.ok(pack.items.some((i) => i.slotKey === 'cover_image' && i.recommendedTool === 'gemini_web'));
  assert.ok(pack.items.some((i) => i.slotKey === 'scene_1_image' && i.recommendedTool === 'google_whisk'));
  assert.ok(pack.items.some((i) => i.slotKey === 'scene_1_video' && i.recommendedTool === 'google_flow'));
});

test('U3: Vietnamese TTS sanitizer and sentence chunker preserve word boundaries', () => {
  const dirty = '[Cảnh 1: Mở đầu] Doanh thu tăng 35% và tiết kiệm $120 nhờ quy trình mới. [Nhạc sôi động]';
  const clean = sanitizeScriptForTts(dirty);
  assert.ok(!clean.includes('[Cảnh 1'));
  assert.ok(clean.includes('35 phần trăm'));
  assert.ok(clean.includes('120 đô la'));

  const longSentence =
    'Câu thứ nhất có độ dài vừa phải để kiểm tra ngắt đoạn. Câu thứ hai tiếp tục giải thích chi tiết về luồng xây kênh tự động hóa trên Google Drive.';
  const chunks = chunkTextForTts(longSentence, 120);
  assert.equal(chunks.length, 2);
});

test('U4: WAV header builder, duration measurement, and multi-chunk concatenation', () => {
  const oneSecPcm = new Uint8Array(48000);
  const header = buildWavHeader({ dataByteLength: oneSecPcm.byteLength, sampleRate: 24000 });
  const wav1 = new Uint8Array(44 + oneSecPcm.byteLength);
  wav1.set(header, 0);
  wav1.set(oneSecPcm, 44);

  const metrics = measureWavDurationFromBytes(wav1);
  assert.equal(metrics.valid, true);
  assert.equal(metrics.durationSec, 1);

  const concat = concatenateGeminiWavBuffers([wav1, wav1], 200);
  assert.ok(concat.durationSec >= 2.19 && concat.durationSec <= 2.21);
});

test('U5: SRT subtitle generator (Voiceover-as-Master-Clock) and Assembly Manifest v3', () => {
  assert.equal(formatSrtTimestamp(65.432), '00:01:05,432');

  const srtRes = buildSrtFromSceneTimings({
    scenes: [
      { scene: 1, durationSec: 5, captionVi: 'Mở đầu ấn tượng' },
      { scene: 2, durationSec: 5, captionVi: 'Giải pháp thực tế' }
    ],
    masterVoiceoverDurationSec: 12
  });

  assert.equal(srtRes.totalDurationSec, 12);
  assert.equal(srtRes.segments[0].durationSec, 6);
  assert.ok(srtRes.srtContent.includes('00:00:00,000 --> 00:00:06,000'));

  const manifest = buildAssemblyManifestJson({
    channelId: 'ch_1',
    itemId: 'item_1',
    topic: 'Cà phê đặc sản',
    productionMode: 'manual_all',
    aspectRatio: '9:16',
    segments: srtRes.segments,
    assets: []
  });
  assert.equal(manifest.schemaVersion, 3);
  assert.equal(manifest.masterDurationSec, 12);
});

test('U6: Cross-browser 3-pass separable box blur, Center Crop, and Vietnamese text wrapping', () => {
  const crop = computeCenterCropRect({
    sourceWidth: 1920,
    sourceHeight: 1080,
    targetWidth: 1080,
    targetHeight: 1920
  });
  assert.equal(crop.sHeight, 1080);
  assert.equal(crop.sWidth, 608);

  const pixels = new Uint8ClampedArray(16 * 16 * 4).fill(200);
  const blurred = applySeparableBoxBlur3Pass(pixels, 16, 16, 3);
  assert.equal(blurred.length, pixels.length);

  const wrapped = wrapVietnameseText(
    'Bí quyết xây dựng kênh TikTok bền vững với gói Google AI Pro',
    220
  );
  assert.ok(wrapped.length >= 2);
});

test('U7: Post Publisher deterministic character count and AI disclosure checklist enrichment', () => {
  const enriched = enrichPostPublisherResult({
    platformIdOrName: 'tiktok',
    result: {
      core: { post_strategy: 'Hook ngắn' },
      platform: {
        final_title_or_hook: 'Bí quyết giữ chân người xem 3 giây đầu',
        final_caption: 'Chia sẻ thực tế giúp tăng tỷ lệ xem hết video.',
        hashtags: ['xaykenh', '#tiktokvn']
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });

  const charCount = enriched.platform.character_count as Record<string, unknown>;
  const checklist = enriched.platform.ai_disclosure_checklist as Record<string, unknown>;
  assert.equal(charCount.within_limit, true);
  assert.equal(charCount.hashtag_count, 2);
  assert.equal(checklist.policy_version, '2026.11-v2.3');
});

test('U8: Pricing schedule (2026 vs 2027 hike), ModeGate & Transactional Budget Ledger', async () => {
  assert.equal(isPost2027PriceHike('2026-11-10T00:00:00Z'), false);
  assert.equal(isPost2027PriceHike('2027-01-02T00:00:00Z'), true);

  const imgCost = estimateMediaCallCostUsd({
    mediaKind: 'image',
    model: 'gemini-nano-banana-2.1',
    imageTier: '1K'
  });
  assert.equal(imgCost, 0.0336);

  resetMemoryLedgersForTest();

  const gateManual = await evaluateModeGateServer({
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'it1',
    mediaKind: 'video'
  });
  assert.equal(gateManual.allowed, false);
  assert.equal(gateManual.httpStatus, 403);
  assert.equal(gateManual.errorCode, 'MANUAL_MODE_ONLY');

  await saveChannelBudgetConfigServer('u1', 'ch1', {
    productionMode: 'controlled_auto',
    monthlyBudgetCapUsd: 10,
    singleVideoCapUsd: 2
  });

  const gate720WithoutDraft = await evaluateModeGateServer({
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'it1',
    mediaKind: 'video',
    requestedResolution: '720p',
    sceneNumber: 1
  });
  assert.equal(gate720WithoutDraft.allowed, false);
  assert.equal(gate720WithoutDraft.errorCode, 'DRAFT_360P_REQUIRED_FIRST');

  const r1 = await reserveBudgetTransactional({
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'it1',
    mediaKind: 'image',
    estimatedUsd: 0.0336
  });
  assert.equal(r1.allowed, true);
  assert.equal(r1.channelLedger.reservedUsd, 0.0336);

  const settled = await settleBudgetTransactional({
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'it1',
    mediaKind: 'image',
    reservedUsd: 0.0336,
    actualUsd: 0.0336
  });
  assert.equal(settled.reservedUsd, 0);
  assert.equal(settled.spentUsd, 0.0336);

  const r2 = await reserveBudgetTransactional({
    ownerId: 'u1',
    channelId: 'ch1',
    itemId: 'it1',
    mediaKind: 'video',
    estimatedUsd: 0.139
  });
  assert.equal(r2.allowed, true);
  const released = await releaseBudgetTransactional({
    ownerId: 'u1',
    channelId: 'ch1',
    reservedUsd: 0.139
  });
  assert.equal(released.reservedUsd, 0);
  assert.equal(released.spentUsd, 0.0336);
});

test('U9: Full 36-scenario End-to-End 12-Agent Verification Suite (T-A1 through T-F6) passes 100%', async () => {
  const report = await runThreeAgentsVerificationSuite({
    mode: 'mock',
    sourceMode: 'sandbox_12_steps'
  });
  assert.equal(report.totalCount, 36);
  assert.equal(report.failedCount, 0);
  assert.equal(report.passedCount, 36);
  assert.equal(report.stepSummaries.length, 12);
  for (const step of report.stepSummaries) {
    assert.equal(step.status, 'passed', `Step ${step.agentId} should be passed`);
    assert.equal(step.schemaValid, true, `Step ${step.agentId} schema should be valid`);
  }
  for (const sc of report.scenarios) {
    assert.equal(sc.passed, true, `Scenario ${sc.id} (${sc.titleVi}) failed: ${sc.actualSummaryVi}`);
  }
});

test('U10: getAgentResponseSchema aligns 100% with DEFAULT_AGENTS_CONFIG required keys across all 12 agents & normalizes 6a/6b/7b synonym payloads', () => {
  const allAgentIds = Object.keys(DEFAULT_AGENTS_CONFIG) as AgentId[];
  for (const agentId of allAgentIds) {
    const cfg = DEFAULT_AGENTS_CONFIG[agentId];
    const schema = getAgentResponseSchema(agentId, 'standard');
    assert.ok(schema, `Schema must exist for ${agentId}`);
    const coreSchema = schema.properties?.core;
    const platSchema = schema.properties?.platform;
    assert.ok(coreSchema && platSchema, `Schema for ${agentId} must have core and platform`);

    const coreProps = Object.keys(coreSchema.properties || {});
    const coreReq = coreSchema.required || [];
    for (const reqKey of cfg.requiredCoreKeys) {
      assert.ok(
        coreProps.includes(reqKey) && coreReq.includes(reqKey),
        `Schema for ${agentId} must define and require core.${reqKey}`
      );
    }

    const platProps = Object.keys(platSchema.properties || {});
    const platReq = platSchema.required || [];
    for (const reqKey of cfg.requiredPlatformKeys) {
      assert.ok(
        platProps.includes(reqKey) && platReq.includes(reqKey),
        `Schema for ${agentId} must define and require platform.${reqKey}`
      );
    }
  }

  // Kiểm tra tương thích khi mô hình trả tên trường thay thế ở 6a (visual_concept / thumbnail_prompts / scene_image_prompts)
  const legacy6aJson = JSON.stringify({
    core: {
      visual_concept: 'Ánh sáng ấm áp quán cà phê buổi sáng',
      color_palette: ['#3E2723', '#D7CCC8'],
      character_consistency_notes: 'Barista áo tạp dề nâu đồng nhất',
      typography_style: 'Be Vietnam Pro Bold'
    },
    platform: {
      thumbnail_prompts: [
        {
          id: 'thumb_1',
          aspect_ratio: '9:16',
          prompt_en: 'Close-up espresso shot pouring, clean background space for text overlay, no text, no letters, no watermark, no typography',
          overlay_text_vi: '3 SAI LẦM PHA CÀ PHÊ',
          safe_zone_note: 'Đặt chữ ở top_safe'
        }
      ],
      scene_image_prompts: [
        {
          scene: 'Cảnh 1',
          aspect_ratio: '9:16',
          prompt_en: 'Grinding fresh coffee beans, clean background space for text overlay, no text, no letters, no watermark, no typography',
          overlay_text_vi: 'Xay hạt đúng cỡ',
          purpose: 'Mở đầu thu hút'
        }
      ]
    },
    assumptions: [],
    verify_next: [],
    sources: []
  });

  const validatedLegacy6a = parseAndValidateAgentJson(legacy6aJson, 'image_gen');
  assert.equal(validatedLegacy6a.valid, true);
  if (validatedLegacy6a.valid) {
    assert.ok(String(validatedLegacy6a.data.core.visual_style_guide).includes('Ánh sáng ấm áp'));
    assert.equal(validatedLegacy6a.data.platform.aspect_ratio, '9:16');
    assert.ok(validatedLegacy6a.data.platform.cover_image);
    assert.ok(Array.isArray(validatedLegacy6a.data.platform.scene_images));
  }
});

test('U11 — getAgentOutputUsageGuide cung cấp đầy đủ hướng dẫn sử dụng Output cho toàn bộ 12 Agent', async () => {
  const { getAgentOutputUsageGuide } = await import('../config/agentOutputGuides.config');
  const allAgentIds: AgentId[] = [
    'research',
    'strategy',
    'planner',
    'script',
    'packaging',
    'production',
    'image_gen',
    'video_gen',
    'qa',
    'post_publisher',
    'analytics',
    'adapter'
  ];

  for (const agentId of allAgentIds) {
    const guide = getAgentOutputUsageGuide(agentId);
    assert.ok(guide, `Guide must exist for ${agentId}`);
    assert.equal(guide.agentId, agentId);
    assert.ok(guide.quickSummaryVi.length > 10, `quickSummaryVi must be populated for ${agentId}`);
    assert.ok(guide.downstreamFlowVi.length > 5, `downstreamFlowVi must be populated for ${agentId}`);
    assert.ok(guide.coreLayer.keyFields.length >= 1, `coreLayer keyFields must exist for ${agentId}`);
    assert.ok(guide.coreLayer.usageSummaryVi.length > 5, `coreLayer usageSummaryVi must exist for ${agentId}`);
    assert.ok(guide.platformLayer.keyFields.length >= 1, `platformLayer keyFields must exist for ${agentId}`);
    assert.ok(guide.platformLayer.usageSummaryVi.length > 5, `platformLayer usageSummaryVi must exist for ${agentId}`);
    assert.equal(guide.actionStepsVi.length, 3, `actionStepsVi must have 3 steps for ${agentId}`);
    assert.ok(guide.proTipVi.length > 10, `proTipVi must be populated for ${agentId}`);
  }
});

test('U12 — classifyCalendarItemFormatMediaRequirement, resolveItemContentMediaKind & resolvePipelineContentMediaSummary ẩn render video cho nội dung ảnh/văn bản', async () => {
  const {
    classifyCalendarItemFormatMediaRequirement,
    resolveItemContentMediaKind,
    resolvePipelineContentMediaSummary
  } = await import('./contextBuilder');
  const { getPresetPlatformProfiles } = await import('../config/defaultPlatforms');
  const profiles = getPresetPlatformProfiles('local');
  const fb = profiles.find((p) => p.id === 'facebook')!;
  const threads = profiles.find((p) => p.id === 'threads')!;

  const reelsReq = classifyCalendarItemFormatMediaRequirement('reels', fb);
  assert.equal(reelsReq.category, 'video');
  assert.equal(reelsReq.needsImageGen, true);
  assert.equal(reelsReq.needsVideoGen, true);

  const carouselReq = classifyCalendarItemFormatMediaRequirement('carousel_album', fb);
  assert.equal(carouselReq.category, 'image');
  assert.equal(carouselReq.needsImageGen, true);
  assert.equal(carouselReq.needsVideoGen, false);

  const threadReq = classifyCalendarItemFormatMediaRequirement('thread_series', threads);
  assert.equal(threadReq.category, 'text');
  assert.equal(threadReq.needsImageGen, false);
  assert.equal(threadReq.needsVideoGen, false);

  // Kiểm tra resolveItemContentMediaKind khi kết quả Script Agent trả về format_id dạng ảnh (text_photo)
  const itemMediaFromAgent = resolveItemContentMediaKind({
    item: {
      id: 'item_1',
      channelId: 'ch_1',
      ownerId: 'local',
      day: 1,
      topic: 'Bài chia sẻ kèm ảnh',
      pillar: 'Giáo dục',
      goal: 'Tương tác',
      formatId: 'reels', // Dù ban đầu là reels nhưng kết quả Script Agent đã chuyển sang text_photo
      status: 'in_progress',
      origin: 'planner',
      publishedUrl: '',
      publishedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    itemOutputs: [
      {
        id: 'out_script_1',
        channelId: 'ch_1',
        ownerId: 'local',
        agentId: 'script',
        itemId: 'item_1',
        version: 1,
        status: 'approved',
        notes: '',
        contextSent: '',
        inherited: false,
        approvedAt: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        result: {
          core: { key_message: 'M', story_beats: ['1'], evidence: ['E'] },
          platform: {
            format_id: 'text_photo',
            hooks: ['H1'],
            script: { hook: 'H', problem: 'P', main: 'M', climax: 'C', cta: 'CTA' },
            on_screen_captions: []
          },
          assumptions: [],
          verify_next: [],
          sources: []
        }
      }
    ],
    platformProfile: fb
  });
  assert.equal(itemMediaFromAgent.category, 'image');
  assert.equal(itemMediaFromAgent.needsVideoGen, false);

  // Kiểm tra resolvePipelineContentMediaSummary khi kết quả Strategy Agent chỉ có định dạng ảnh/văn bản
  const { inspectAgentOutputVideoSupport } = await import('./contextBuilder');
  const pipelineImageOnly = resolvePipelineContentMediaSummary({
    outputs: [
      {
        id: 'out_strat_1',
        channelId: 'ch_1',
        ownerId: 'local',
        agentId: 'strategy',
        itemId: null,
        version: 1,
        status: 'approved',
        notes: '',
        contextSent: '',
        inherited: false,
        approvedAt: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        result: {
          core: {},
          platform: {
            format_mix: [
              { format_id: 'carousel_album', percentage: 60 },
              { format_id: 'text_photo', percentage: 40 }
            ]
          },
          assumptions: [],
          verify_next: [],
          sources: []
        }
      }
    ],
    platformProfile: fb
  });
  assert.equal(pipelineImageOnly.hasVideoContent, false);
  assert.equal(pipelineImageOnly.hasImageContent, true);
  assert.equal(pipelineImageOnly.dominantCategory, 'image');

  const stratVideoSupport = inspectAgentOutputVideoSupport({
    output: {
      id: 'out_strat_1',
      channelId: 'ch_1',
      ownerId: 'local',
      agentId: 'strategy',
      itemId: null,
      version: 1,
      status: 'approved',
      notes: '',
      contextSent: '',
      inherited: false,
      approvedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [], type: 'text' }
    },
    platformProfile: fb
  });
  assert.equal(stratVideoSupport.supportsVideo, false);
  assert.equal(stratVideoSupport.outputCategory, 'text');
  assert.equal(stratVideoSupport.contentTypeLabelVi, 'Văn bản');
  assert.equal(stratVideoSupport.warningBadgeVi, 'Không hỗ trợ video');
  assert.equal(stratVideoSupport.disabledReasonVi, 'Tính năng này chỉ khả dụng cho các nội dung định dạng video');

  const imageGenSupport = inspectAgentOutputVideoSupport({
    agentId: 'image_gen',
    platformProfile: fb
  });
  assert.equal(imageGenSupport.outputCategory, 'image');
  assert.equal(imageGenSupport.contentTypeLabelVi, 'Ảnh');

  const explicitVideoSupport = inspectAgentOutputVideoSupport({
    output: {
      id: 'out_vid_1',
      channelId: 'ch_1',
      ownerId: 'local',
      agentId: 'video_gen',
      itemId: 'item_1',
      version: 1,
      status: 'approved',
      notes: '',
      contextSent: '',
      inherited: false,
      approvedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [], type: 'video' }
    },
    platformProfile: fb
  });
  assert.equal(explicitVideoSupport.supportsVideo, true);
  assert.equal(explicitVideoSupport.outputCategory, 'video');
  assert.equal(explicitVideoSupport.contentTypeLabelVi, 'Video');
});

test('U13 — Đồng nhất hiển thị Ảnh, Âm thanh, Video ngay khi import tại mọi nơi preview (không revoke nhầm Blob URL)', async () => {
  const {
    clearLocalMediaStoreForTest,
    enqueueDriveMediaUpload,
    getItemMediaAssets,
    getItemPreviewUrlsMap,
    getLocalPreviewUrlForAsset,
    subscribeItemMediaAssets,
    upsertItemMediaAsset
  } = await import('../services/driveUploadQueue');

  clearLocalMediaStoreForTest();

  let latestNotifiedCount = 0;
  let latestPreviewMap: Record<string, string> = {};
  const unsub = subscribeItemMediaAssets('ch_sync', 'item_sync', (assets, previews) => {
    latestNotifiedCount = assets.length;
    latestPreviewMap = previews;
  });

  const imgBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  const imgAsset = {
    id: 'asset_cover_image_1',
    ownerId: 'local',
    channelId: 'ch_sync',
    itemId: 'item_sync',
    outputId: 'local_image_gen_item_sync',
    agentId: 'image_gen' as const,
    sceneNumber: 0,
    slotKey: 'cover_image',
    kind: 'image' as const,
    source: 'manual_imported' as const,
    productionModeAtCreation: 'manual_all' as const,
    fileName: 'cover.png',
    mimeType: 'image/png',
    sizeBytes: imgBlob.size,
    aspectRatio: '9:16' as const,
    fitMode: 'blurred_pad' as const,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only' as const,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z'
  };

  // Bước 1: Upsert rồi gọi enqueueDriveMediaUpload — URL không bị revoke và giữ nguyên cùng 1 chuỗi blob:
  const { previewUrl: firstUrl } = upsertItemMediaAsset(imgAsset, imgBlob);
  assert.ok(firstUrl && firstUrl.startsWith('blob:'));
  await enqueueDriveMediaUpload({
    asset: imgAsset,
    blob: imgBlob,
    channelName: 'Kênh Test',
    day: 1,
    topic: 'Chủ đề 1',
    syncImmediately: false
  });
  const afterEnqueueUrl = getLocalPreviewUrlForAsset(imgAsset.id, {
    channelId: 'ch_sync',
    itemId: 'item_sync',
    slotKey: 'cover_image'
  });
  assert.equal(afterEnqueueUrl, firstUrl, 'Blob URL không được bị revoke sau khi enqueue');

  // Bước 2: Nhập tiếp Âm thanh (master_voiceover) và Video (scene_1_video) ở bước 6b
  const audioBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' });
  const audioAsset = {
    ...imgAsset,
    id: 'asset_voice_1',
    agentId: 'video_gen' as const,
    slotKey: 'master_voiceover',
    kind: 'audio' as const,
    fileName: 'voiceover.wav',
    mimeType: 'audio/wav'
  };
  await enqueueDriveMediaUpload({
    asset: audioAsset,
    blob: audioBlob,
    channelName: 'Kênh Test',
    day: 1,
    topic: 'Chủ đề 1',
    syncImmediately: false
  });

  const videoBlob = new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/mp4' });
  const videoAsset = {
    ...imgAsset,
    id: 'asset_video_1',
    agentId: 'video_gen' as const,
    sceneNumber: 1,
    slotKey: 'scene_1_video',
    kind: 'video' as const,
    fileName: 'scene1.mp4',
    mimeType: 'video/mp4'
  };
  await enqueueDriveMediaUpload({
    asset: videoAsset,
    blob: videoBlob,
    channelName: 'Kênh Test',
    day: 1,
    topic: 'Chủ đề 1',
    syncImmediately: false
  });

  // Kiểm tra đồng nhất giữa 6a, 6b, 7b thông qua store dùng chung
  const allAssets = getItemMediaAssets('ch_sync', 'item_sync');
  const allPreviews = getItemPreviewUrlsMap('ch_sync', 'item_sync');
  assert.equal(allAssets.length, 3);
  assert.equal(latestNotifiedCount, 3);
  assert.ok(allPreviews['cover_image']?.startsWith('blob:'));
  assert.ok(allPreviews['master_voiceover']?.startsWith('blob:'));
  assert.ok(allPreviews['scene_1_video']?.startsWith('blob:'));
  assert.equal(latestPreviewMap['cover_image'], firstUrl);

  unsub();
  clearLocalMediaStoreForTest();
});

test('U14 — Multi-Track Timeline Previewer: click chọn phân cảnh (Cảnh 1, Cảnh 2, Cảnh 3) khớp chính xác không bị lệch sang cảnh trước và hiển thị đúng media từng cảnh', async () => {
  const {
    buildSrtFromSceneTimings,
    resolveActiveTimelineSegment,
    resolveSceneMediaAssetForTimeline
  } = await import('./manifestAndSrtBuilder');

  const { segments } = buildSrtFromSceneTimings({
    scenes: [
      { scene: 1, durationSec: 6, captionVi: 'Cảnh 1: Mở đầu' },
      { scene: 2, durationSec: 6, captionVi: 'Cảnh 2: Phân tích' },
      { scene: 3, durationSec: 6, captionVi: 'Cảnh 3: Kết luận' }
    ]
  });

  // Ranh giới liên tiếp: Cảnh 1 [0..6], Cảnh 2 [6..12], Cảnh 3 [12..18]
  assert.equal(segments[0].startSec, 0);
  assert.equal(segments[0].endSec, 6);
  assert.equal(segments[1].startSec, 6);
  assert.equal(segments[1].endSec, 12);
  assert.equal(segments[2].startSec, 12);
  assert.equal(segments[2].endSec, 18);

  // Khi click Cảnh 1 (cursorSec = 0) -> phải trả về Cảnh 1
  const seg1 = resolveActiveTimelineSegment({
    segments,
    cursorSec: segments[0].startSec,
    selectedScene: 1
  });
  assert.equal(seg1?.scene, 1);
  assert.equal(seg1?.captionVi, 'Cảnh 1: Mở đầu');

  // Khi click Cảnh 2 (cursorSec = 6, trùng với endSec của Cảnh 1) -> phải trả về Cảnh 2 (không được lệch về Cảnh 1!)
  const seg2ByCursorOnly = resolveActiveTimelineSegment({
    segments,
    cursorSec: segments[1].startSec
  });
  assert.equal(seg2ByCursorOnly?.scene, 2, 'Tại mốc biên 6.0s phải khớp sang Cảnh 2, không bị dính ở Cảnh 1');

  const seg2Explicit = resolveActiveTimelineSegment({
    segments,
    cursorSec: segments[1].startSec,
    selectedScene: 2
  });
  assert.equal(seg2Explicit?.scene, 2);
  assert.equal(seg2Explicit?.captionVi, 'Cảnh 2: Phân tích');

  // Khi click Cảnh 3 (cursorSec = 12, trùng với endSec của Cảnh 2) -> phải trả về Cảnh 3 (không được lệch về Cảnh 2!)
  const seg3ByCursorOnly = resolveActiveTimelineSegment({
    segments,
    cursorSec: segments[2].startSec
  });
  assert.equal(seg3ByCursorOnly?.scene, 3, 'Tại mốc biên 12.0s phải khớp sang Cảnh 3, không bị dính ở Cảnh 2');

  const seg3Explicit = resolveActiveTimelineSegment({
    segments,
    cursorSec: segments[2].startSec,
    selectedScene: 3
  });
  assert.equal(seg3Explicit?.scene, 3);
  assert.equal(seg3Explicit?.captionVi, 'Cảnh 3: Kết luận');

  // Kiểm tra matching tài sản media đúng từng phân cảnh (không lấy nhầm video Cảnh 1 sang Cảnh 2/3)
  const baseAsset = {
    ownerId: 'local',
    channelId: 'ch_1',
    itemId: 'item_1',
    outputId: 'out_1',
    agentId: 'video_gen' as const,
    source: 'manual_imported' as const,
    productionModeAtCreation: 'manual_all' as const,
    mimeType: 'video/mp4',
    sizeBytes: 1024,
    aspectRatio: '9:16' as const,
    fitMode: 'blurred_pad' as const,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only' as const,
    createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z'
  };

  const sampleAssets = [
    {
      ...baseAsset,
      id: 'asset_cover',
      sceneNumber: 0,
      slotKey: 'cover_image',
      kind: 'image' as const,
      fileName: 'cover.png'
    },
    {
      ...baseAsset,
      id: 'asset_sc1_vid',
      sceneNumber: 1,
      slotKey: 'scene_1_video',
      kind: 'video' as const,
      fileName: 'scene1.mp4'
    },
    {
      ...baseAsset,
      id: 'asset_sc2_img',
      sceneNumber: 2,
      slotKey: 'scene_2_image',
      kind: 'image' as const,
      fileName: 'scene2.png'
    }
  ];

  const m1 = resolveSceneMediaAssetForTimeline({ assets: sampleAssets, sceneNumber: 1 });
  assert.equal(m1?.id, 'asset_sc1_vid');

  const m2 = resolveSceneMediaAssetForTimeline({ assets: sampleAssets, sceneNumber: 2 });
  assert.equal(m2?.id, 'asset_sc2_img');

  // Cảnh 3 chưa có media riêng -> phải trả về null (không được lấy nhầm video của Cảnh 1!)
  const m3 = resolveSceneMediaAssetForTimeline({ assets: sampleAssets, sceneNumber: 3 });
  assert.equal(m3, null);
});

test('U15 — computeSevenDayDailyRunStats tổng hợp chính xác số lượt gọi Gemini API thực tế 7 ngày gần nhất so với DAILY_RUN_LIMIT', async () => {
  const { computeSevenDayDailyRunStats, getTodayDateIdVN } = await import('./contextBuilder');

  const fixedNow = new Date('2026-11-12T02:00:00.000Z');
  const todayId = getTodayDateIdVN(fixedNow);
  const yesterdayId = getTodayDateIdVN(new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000));

  const sampleRecords = [
    {
      id: 'uc_1',
      dateId: yesterdayId,
      timestamp: new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000).toISOString(),
      uid: 'u1',
      agentId: 'research' as const,
      model: 'gemini-3-flash-preview',
      thinkingParamUsed: 'low',
      promptTokens: 500,
      outputTokens: 300,
      thoughtsTokens: 50,
      cachedTokens: 0,
      searchQueryCount: 1,
      latencyMs: 1200,
      attempts: 1,
      finishReason: 'STOP',
      resultStatus: 'ok' as const
    },
    {
      id: 'uc_2',
      dateId: yesterdayId,
      timestamp: new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000).toISOString(),
      uid: 'u1',
      agentId: 'strategy' as const,
      model: 'gemini-3-flash-preview',
      thinkingParamUsed: 'low',
      promptTokens: 400,
      outputTokens: 200,
      thoughtsTokens: 0,
      cachedTokens: 400,
      searchQueryCount: 0,
      latencyMs: 10,
      attempts: 0,
      finishReason: 'STOP',
      resultStatus: 'reused' as const
    },
    {
      id: 'uc_3',
      dateId: todayId,
      timestamp: fixedNow.toISOString(),
      uid: 'u1',
      agentId: 'planner' as const,
      model: 'gemini-3-flash-preview',
      thinkingParamUsed: 'low',
      promptTokens: 600,
      outputTokens: 400,
      thoughtsTokens: 100,
      cachedTokens: 0,
      searchQueryCount: 0,
      latencyMs: 1500,
      attempts: 1,
      finishReason: 'STOP',
      resultStatus: 'ok' as const
    }
  ];

  const stats7d = computeSevenDayDailyRunStats({
    records: sampleRecords,
    uid: 'u1',
    todayUserRunsOverride: 6,
    dailyRunLimit: 30,
    now: fixedNow
  });

  assert.equal(stats7d.length, 7);
  const yesterdayBar = stats7d[5];
  const todayBar = stats7d[6];

  assert.equal(yesterdayBar.dateId, yesterdayId);
  assert.equal(yesterdayBar.runs, 1, 'Lượt reused không tính vào số lượt gọi Gemini API thực tế');
  assert.equal(yesterdayBar.reusedRuns, 1);
  assert.equal(yesterdayBar.remainingRuns, 29);

  assert.equal(todayBar.dateId, todayId);
  assert.equal(todayBar.isToday, true);
  assert.equal(todayBar.runs, 6);
  assert.equal(todayBar.dailyRunLimit, 30);
  assert.equal(todayBar.usagePct, 20);
  assert.equal(todayBar.remainingRuns, 24);
});

test('U16 — Dữ liệu tab Tình trạng (biểu đồ 7 ngày & bảng 7 ngày theo Agent) không bị mất về 0 sau khi /api/status trả về bộ đếm bộ nhớ rỗng', async () => {
  const {
    computeSevenDayDailyRunStats,
    mergeSevenDayAgentStatsWithOutputs,
    getTodayDateIdVN
  } = await import('./contextBuilder');

  const fixedNow = new Date('2026-11-12T04:00:00.000Z');
  const todayId = getTodayDateIdVN(fixedNow);
  const twoDaysAgoDate = new Date(fixedNow.getTime() - 2 * 24 * 60 * 60 * 1000);
  const twoDaysAgoId = getTodayDateIdVN(twoDaysAgoDate);

  const savedOutputs = [
    {
      id: 'out_persist_1',
      ownerId: 'local',
      channelId: 'ch_initial_1',
      itemId: null,
      agentId: 'research' as const,
      version: 1,
      status: 'approved' as const,
      notes: '',
      inherited: false,
      result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] },
      createdAt: fixedNow.toISOString(),
      approvedAt: fixedNow.toISOString()
    },
    {
      id: 'out_persist_2',
      ownerId: 'local',
      channelId: 'ch_initial_1',
      itemId: null,
      agentId: 'strategy' as const,
      version: 1,
      status: 'approved' as const,
      notes: '',
      inherited: false,
      result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] },
      createdAt: twoDaysAgoDate.toISOString(),
      approvedAt: twoDaysAgoDate.toISOString()
    }
  ];

  // Giả lập phản hồi /api/status trả về 7 ngày toàn 0 (khi server mới khởi động lại)
  const zeroServerDailyRuns = computeSevenDayDailyRunStats({
    records: [],
    dailyRunLimit: 30,
    now: fixedNow
  });
  assert.equal(zeroServerDailyRuns.every((d) => d.runs === 0), true);

  // Khi hợp nhất với fallbackOutputs của người dùng, dữ liệu 7 ngày phải giữ nguyên (không bị mất về 0)
  const mergedDailyRuns = computeSevenDayDailyRunStats({
    serverDailyRuns: zeroServerDailyRuns,
    todayUserRunsOverride: 0,
    dailyRunLimit: 30,
    fallbackOutputs: savedOutputs,
    now: fixedNow
  });

  const twoDaysAgoBar = mergedDailyRuns.find((d) => d.dateId === twoDaysAgoId);
  const todayBar = mergedDailyRuns.find((d) => d.dateId === todayId);
  assert.equal(twoDaysAgoBar?.runs, 1, 'Không được mất dữ liệu lượt chạy cách đây 2 ngày khi /api/status trả về 0');
  assert.equal(todayBar?.runs, 1, 'Không được mất dữ liệu lượt chạy hôm nay khi /api/status trả về 0');

  // Bảng 7 ngày theo Agent phải có đủ 9 dòng cả trước và sau khi /api/status trả về
  const initialTable = mergeSevenDayAgentStatsWithOutputs({
    serverStats: null,
    fallbackOutputs: savedOutputs,
    now: fixedNow
  });
  assert.equal(initialTable.length, 9);
  assert.equal(initialTable.find((r) => r.agentId === 'research')?.runs, 1);
  assert.equal(initialTable.find((r) => r.agentId === 'strategy')?.runs, 1);

  const zeroServerTable = mergeSevenDayAgentStatsWithOutputs({
    serverStats: null,
    fallbackOutputs: [],
    now: fixedNow
  });
  const afterStatusTable = mergeSevenDayAgentStatsWithOutputs({
    serverStats: zeroServerTable,
    fallbackOutputs: savedOutputs,
    now: fixedNow
  });
  assert.equal(afterStatusTable.find((r) => r.agentId === 'research')?.runs, 1);
  assert.equal(afterStatusTable.find((r) => r.agentId === 'strategy')?.runs, 1);
});

test('U17 — /api/search/sync đồng bộ outputs của workspace sang /api/status và /api/usage/7days', async () => {
  const expressMod = await import('express');
  const { createApiRouter } = await import('../server/apiHandler');

  const app = expressMod.default();
  app.use(expressMod.default.json());
  app.use(
    '/api',
    createApiRouter({
      initialConfig: {
        allowedEmails: ['owner@example.com'],
        adminEmail: 'owner@example.com'
      },
      persistUsageToDisk: false,
      tokenVerifier: async () => ({
        uid: 'u_sync_1',
        email: 'owner@example.com',
        emailVerified: true
      })
    }).router
  );

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/api`;
    const nowIso = new Date().toISOString();

    const syncRes = await fetch(`${baseUrl}/search/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Token': 'mock-valid-token'
      },
      body: JSON.stringify({
        outputs: [
          {
            id: 'out_sync_1',
            ownerId: 'u_sync_1',
            channelId: 'ch_1',
            agentId: 'research',
            itemId: null,
            version: 1,
            status: 'approved',
            inherited: false,
            notes: '',
            result: { core: {}, platform: {} },
            createdAt: nowIso,
            approvedAt: nowIso
          }
        ]
      })
    });
    const syncJson = (await syncRes.json()) as { ok: boolean; counts: { outputs: number } };
    assert.equal(syncJson.ok, true);
    assert.equal(syncJson.counts.outputs, 1);

    const statusRes = await fetch(`${baseUrl}/status`, {
      headers: { 'X-Firebase-Token': 'mock-valid-token' }
    });
    const statusJson = (await statusRes.json()) as {
      userDailyRuns: number;
      sevenDayAgentStats: Array<{ agentId: string; runs: number }>;
      sevenDayDailyRuns: Array<{ isToday: boolean; runs: number }>;
    };
    assert.equal(statusJson.userDailyRuns, 1);
    assert.equal(
      statusJson.sevenDayAgentStats.find((r) => r.agentId === 'research')?.runs,
      1
    );
    assert.equal(
      statusJson.sevenDayDailyRuns.find((d) => d.isToday)?.runs,
      1
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('U18 — Hướng dẫn sử dụng Output: resolveGuideFieldJumpTarget, parseGuideTextWithJumpLinks & getAgentQuickCopyTargets ánh xạ đầy đủ link nhảy nhanh cho cả 12 Agent', async () => {
  const {
    AGENT_OUTPUT_USAGE_GUIDES,
    getAgentQuickCopyTargets,
    parseGuideTextWithJumpLinks,
    resolveGuideFieldJumpTarget
  } = await import('../config/agentOutputGuides.config');

  const allAgentIds = Object.keys(AGENT_OUTPUT_USAGE_GUIDES) as Array<
    keyof typeof AGENT_OUTPUT_USAGE_GUIDES
  >;
  assert.equal(allAgentIds.length, 12, 'Phải có đầy đủ hướng dẫn cho cả 12 Agent');

  for (const agentId of allAgentIds) {
    const quickTargets = getAgentQuickCopyTargets(agentId);
    assert.ok(
      quickTargets.length >= 2,
      `Agent ${agentId} phải có ít nhất 2 mục tiêu nhảy nhanh tới nơi sao chép`
    );
    for (const t of quickTargets) {
      assert.ok(t.primaryKey.length > 0);
      assert.ok(t.candidateSelectors.length > 0);
      assert.ok(t.displayLabelVi.length > 0);
    }

    // Kiểm tra các bước hành động (actionStepsVi) có ít nhất 1 liên kết nhảy nhanh inline
    const guide = AGENT_OUTPUT_USAGE_GUIDES[agentId];
    const combinedStepsText = guide.actionStepsVi.join(' ');
    const segments = parseGuideTextWithJumpLinks(combinedStepsText, agentId);
    const linkSegments = segments.filter((s) => s.type === 'link' && s.target);
    assert.ok(
      linkSegments.length >= 1,
      `Quy trình 3 bước của Agent ${agentId} phải tự động gắn link nhảy tới thành phần được nhắc đến`
    );
  }

  // Kiểm tra ánh xạ chính xác các trường tiêu biểu có chú thích hoặc công cụ đặc thù
  const profileTarget = resolveGuideFieldJumpTarget(
    'profile_setup (Tên, Bio, Ảnh bìa)',
    'strategy'
  );
  assert.equal(profileTarget.primaryKey, 'profile_setup');
  assert.equal(profileTarget.candidateSelectors.includes('profile_setup'), true);

  const canvasTarget = resolveGuideFieldJumpTarget(
    '"Trình dựng chữ Tiếng Việt (Canvas)"',
    'image_gen'
  );
  assert.equal(canvasTarget.primaryKey, 'media_canvas_overlay');
  assert.equal(canvasTarget.candidateSelectors[0], 'media_canvas_overlay');

  const srtTarget = resolveGuideFieldJumpTarget('"Tải phụ đề .SRT"', 'video_gen');
  assert.equal(srtTarget.primaryKey, 'media_srt_export');
  assert.equal(srtTarget.candidateSelectors[0], 'media_srt_export');
});

test('U19 — translateFirestoreErrorToVietnamese xử lý chi tiết các mã lỗi cụ thể từ Firebase và gợi ý hành động khắc phục rõ ràng', async () => {
  const {
    extractFirestoreErrorCode,
    translateFirestoreErrorToVietnamese,
    OperationType
  } = await import('../lib/data/errors');

  // 1. permission-denied (kèm ngữ cảnh thao tác, đường dẫn và emailVerified = false)
  const permDeniedMsg = translateFirestoreErrorToVietnamese(
    { code: 'firestore/permission-denied', message: 'Missing or insufficient permissions.' },
    { operationType: OperationType.UPDATE, path: 'channels/ch_1', emailVerified: false, userId: 'u_1' }
  );
  assert.ok(permDeniedMsg.includes('permission-denied'));
  assert.ok(permDeniedMsg.includes('Từ chối quyền truy cập Firestore'));
  assert.ok(permDeniedMsg.includes('email_verified = false'));
  assert.ok(permDeniedMsg.includes('channels/ch_1'));
  assert.ok(permDeniedMsg.includes('Cách khắc phục:'));
  assert.ok(permDeniedMsg.includes('Kiểm toán Quyền sở hữu'));

  // 2. resource-exhausted (chạm hạn mức đọc miễn phí & gợi ý Local Recovery Buffer + Sao lưu JSON)
  const quotaMsg = translateFirestoreErrorToVietnamese({
    code: 'resource-exhausted',
    message: "Quota exceeded for quota metric 'Free daily read units per project (free tier database)'"
  });
  assert.ok(quotaMsg.includes('resource-exhausted'));
  assert.ok(quotaMsg.includes('50.000 lượt đọc/ngày'));
  assert.ok(quotaMsg.includes('Cách khắc phục:'));
  assert.ok(quotaMsg.includes('Local Recovery Buffer'));
  assert.ok(quotaMsg.includes('Xuất bản sao lưu (.json)'));

  // 3. unavailable, deadline-exceeded, unauthenticated, not-found, already-exists
  const unavailableMsg = translateFirestoreErrorToVietnamese(
    new Error('Failed to get document because the client is offline.')
  );
  assert.ok(unavailableMsg.includes('unavailable'));
  assert.ok(unavailableMsg.includes('Cách khắc phục:'));
  assert.ok(unavailableMsg.includes('Đồng bộ lại lên Firestore'));

  const deadlineMsg = translateFirestoreErrorToVietnamese({ code: 'deadline-exceeded' });
  assert.ok(deadlineMsg.includes('deadline-exceeded'));
  assert.ok(deadlineMsg.includes('Cách khắc phục:'));

  const unauthMsg = translateFirestoreErrorToVietnamese({ code: 'auth/user-token-expired' });
  assert.equal(extractFirestoreErrorCode({ code: 'auth/user-token-expired' }), 'unauthenticated');
  assert.ok(unauthMsg.includes('unauthenticated'));
  assert.ok(unauthMsg.includes('Đăng nhập Google'));

  const notFoundMsg = translateFirestoreErrorToVietnamese({ code: 'not-found' });
  assert.ok(notFoundMsg.includes('not-found'));
  assert.ok(notFoundMsg.includes('Đồng bộ lại trạng thái'));

  const alreadyExistsMsg = translateFirestoreErrorToVietnamese({ code: 'already-exists' });
  assert.ok(alreadyExistsMsg.includes('already-exists'));
  assert.ok(alreadyExistsMsg.includes('Cách khắc phục:'));

  // 4. failed-precondition (thiếu composite index kèm link Console vs mở nhiều tab)
  const indexErrMsg = translateFirestoreErrorToVietnamese(
    new Error(
      'The query requires an index. You can create it here: https://console.firebase.google.com/project/demo/firestore/indexes?create_composite=abc'
    )
  );
  assert.ok(indexErrMsg.includes('failed-precondition'));
  assert.ok(indexErrMsg.includes('https://console.firebase.google.com/project/demo/firestore/indexes?create_composite=abc'));
  assert.ok(indexErrMsg.includes('Cách khắc phục:'));

  // 5. aborted, invalid-argument (>1MB), cancelled, popup-blocked
  const abortedMsg = translateFirestoreErrorToVietnamese({ code: 'aborted' });
  assert.ok(abortedMsg.includes('aborted'));
  assert.ok(abortedMsg.includes('Cách khắc phục:'));

  const oversizedMsg = translateFirestoreErrorToVietnamese(
    new Error('Document exceeds the maximum allowed size of 1048576 bytes.')
  );
  assert.equal(extractFirestoreErrorCode(new Error('exceeds the maximum allowed size of 1048576 bytes')), 'invalid-argument');
  assert.ok(oversizedMsg.includes('invalid-argument'));
  assert.ok(oversizedMsg.includes('1MB'));
  assert.ok(oversizedMsg.includes('Media Studio'));

  const popupBlockedMsg = translateFirestoreErrorToVietnamese({ code: 'auth/popup-blocked' });
  assert.ok(popupBlockedMsg.includes('popup-blocked'));
  assert.ok(popupBlockedMsg.includes('Cách khắc phục:'));

  // 6. Giải mã tự động chuỗi JSON FirestoreErrorInfo do handleFirestoreError ném ra
  const wrappedJsonError = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      operationType: 'write',
      path: 'outputs/out_123',
      authInfo: { userId: 'u_99', emailVerified: true }
    })
  );
  const unwrappedTranslation = translateFirestoreErrorToVietnamese(wrappedJsonError);
  assert.ok(unwrappedTranslation.includes('permission-denied'));
  assert.ok(unwrappedTranslation.includes('outputs/out_123'));
  assert.ok(unwrappedTranslation.includes('Cách khắc phục:'));
});

test('U20 — AnalyticsView: buildPostStatusChartData tổng hợp chính xác số lượng bài đăng theo 3 trạng thái (Đã duyệt, Đang chờ, Nháp) cho Recharts', async () => {
  const { buildPostStatusChartData } = await import('./contextBuilder');

  const nowIso = '2026-11-13T00:00:00.000Z';
  const sampleItems = [
    {
      id: 'item_ch1_d1',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 1,
      topic: 'Bài 1 đã xuất bản',
      formatId: 'short_video',
      goal: 'Reach',
      pillar: 'P1',
      origin: 'planner' as const,
      status: 'published' as const,
      publishedAt: nowIso,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'item_ch1_d2',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 2,
      topic: 'Bài 2 sẵn sàng đăng',
      formatId: 'short_video',
      goal: 'Reach',
      pillar: 'P1',
      origin: 'planner' as const,
      status: 'ready' as const,
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'item_ch1_d3',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 3,
      topic: 'Bài 3 đang sản xuất',
      formatId: 'short_video',
      goal: 'Retention',
      pillar: 'P2',
      origin: 'planner' as const,
      status: 'in_progress' as const,
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'item_ch1_d4',
      ownerId: 'u1',
      channelId: 'ch_1',
      day: 4,
      topic: 'Bài 4 bản nháp',
      formatId: 'short_video',
      goal: 'Conversion',
      pillar: 'P3',
      origin: 'planner' as const,
      status: 'idea' as const,
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];

  const summary = buildPostStatusChartData({
    channelId: 'ch_1',
    items: sampleItems,
    outputs: []
  });

  assert.equal(summary.sourceKind, 'calendar_items');
  assert.equal(summary.totalCount, 4);
  assert.equal(summary.approvedCount, 2, 'published + ready được tính vào Đã duyệt');
  assert.equal(summary.pendingCount, 1, 'in_progress được tính vào Đang chờ');
  assert.equal(summary.draftCount, 1, 'idea chưa chạy bước nào được tính vào Nháp');

  assert.equal(summary.buckets.length, 3);
  assert.equal(summary.buckets[0].label, 'Đã duyệt');
  assert.equal(summary.buckets[0].count, 2);
  assert.equal(summary.buckets[0].pct, 50);

  assert.equal(summary.buckets[1].label, 'Đang chờ');
  assert.equal(summary.buckets[1].count, 1);
  assert.equal(summary.buckets[1].pct, 25);

  assert.equal(summary.buckets[2].label, 'Nháp');
  assert.equal(summary.buckets[2].count, 1);
  assert.equal(summary.buckets[2].pct, 25);
});

test('U21 — Google Drive: Duy trì trạng thái đã kết nối (hasValidDriveToken) sau khi reload trang và tự động thu hồi khi hết hạn hoặc đăng xuất', async () => {
  // Mô phỏng window.localStorage & window.sessionStorage trong môi trường Node test
  const memLocal = new Map<string, string>();
  const memSession = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      }
    },
    sessionStorage: {
      getItem: (k: string) => memSession.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memSession.set(k, v);
      },
      removeItem: (k: string) => {
        memSession.delete(k);
      },
      clear: () => {
        memSession.clear();
      }
    }
  };

  try {
    const {
      GOOGLE_DRIVE_SESSION_STORAGE_KEY,
      getCachedDriveAccessToken,
      hasValidDriveToken,
      reloadDriveSessionFromStorage,
      revokeCachedDriveToken,
      setDriveAccessToken,
      subscribeDriveConnectionState
    } = await import('../services/googleDriveService');

    revokeCachedDriveToken();
    assert.equal(hasValidDriveToken(), false);

    const notifiedStates: boolean[] = [];
    const unsub = subscribeDriveConnectionState((connected) => {
      notifiedStates.push(connected);
    });

    // 1. Khi kết nối Google Drive thành công, token được lưu và subscriber nhận connected = true
    setDriveAccessToken('ya29.drive_test_token_persist_123', 3500);
    assert.equal(hasValidDriveToken(), true);
    assert.equal(getCachedDriveAccessToken(), 'ya29.drive_test_token_persist_123');
    assert.equal(notifiedStates[notifiedStates.length - 1], true);
    assert.ok(memLocal.get(GOOGLE_DRIVE_SESSION_STORAGE_KEY)?.includes('ya29.drive_test_token_persist_123'));

    // 2. Mô phỏng người dùng F5 / Reload lại ứng dụng (xóa biến RAM, nạp lại từ storage)
    const restoredAfterReload = reloadDriveSessionFromStorage();
    assert.equal(restoredAfterReload, true, 'Phải khôi phục kết nối Google Drive sau khi reload');
    assert.equal(hasValidDriveToken(), true);
    assert.equal(getCachedDriveAccessToken(), 'ya29.drive_test_token_persist_123');

    // 3. Nếu phiên trong storage đã hết hạn (expiryMs <= Date.now()), khi reload phải tự động dọn sạch và trả về false
    memLocal.set(
      GOOGLE_DRIVE_SESSION_STORAGE_KEY,
      JSON.stringify({
        accessToken: 'ya29.expired_token',
        expiryMs: Date.now() - 5_000,
        scope: 'https://www.googleapis.com/auth/drive.file',
        connectedAt: new Date().toISOString()
      })
    );
    memSession.clear();
    const restoredExpired = reloadDriveSessionFromStorage();
    assert.equal(restoredExpired, false, 'Token hết hạn không được khôi phục sau khi reload');
    assert.equal(hasValidDriveToken(), false);
    assert.equal(memLocal.get(GOOGLE_DRIVE_SESSION_STORAGE_KEY), undefined);

    // 4. Kết nối lại rồi gọi revokeCachedDriveToken() (khi đăng xuất) -> cả RAM và storage đều bị xóa
    setDriveAccessToken('ya29.drive_test_token_2', 3500);
    assert.equal(hasValidDriveToken(), true);
    revokeCachedDriveToken();
    assert.equal(hasValidDriveToken(), false);
    assert.equal(reloadDriveSessionFromStorage(), false);

    unsub();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U22 — Google Session Expiry Warning & In-Place Refresh: computeGoogleSessionStatus và refreshGoogleDriveSession cảnh báo chính xác trước 5 phút & làm mới phiên tại chỗ', async () => {
  const memLocal = new Map<string, string>();
  const memSession = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      }
    },
    sessionStorage: {
      getItem: (k: string) => memSession.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memSession.set(k, v);
      },
      removeItem: (k: string) => {
        memSession.delete(k);
      },
      clear: () => {
        memSession.clear();
      }
    },
    google: {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: {
            callback: (resp: { access_token: string; expires_in: number }) => void;
          }) => ({
            requestAccessToken: () => {
              cfg.callback({
                access_token: 'ya29.refreshed_in_place_token_60m',
                expires_in: 3600
              });
            }
          })
        }
      }
    }
  };

  try {
    const {
      computeGoogleSessionStatus,
      getGoogleSessionStatus,
      refreshGoogleDriveSession,
      revokeCachedDriveToken,
      setDriveAccessToken,
      subscribeGoogleSessionStatus
    } = await import('../services/googleDriveService');

    revokeCachedDriveToken();

    const baseNow = 1_700_000_000_000;

    // 1. Trạng thái disconnected
    const disconnected = computeGoogleSessionStatus({
      token: null,
      expiryMs: 0,
      hadPreviousSession: false,
      nowMs: baseNow
    });
    assert.equal(disconnected.phase, 'disconnected');
    assert.equal(disconnected.connected, false);
    assert.equal(disconnected.expiringSoon, false);
    assert.equal(disconnected.warningMessageVi, null);

    // 2. Trạng thái active (còn 45 phút > 5 phút)
    const active = computeGoogleSessionStatus({
      token: 'ya29.active',
      expiryMs: baseNow + 45 * 60 * 1000,
      hadPreviousSession: true,
      nowMs: baseNow
    });
    assert.equal(active.phase, 'active');
    assert.equal(active.connected, true);
    assert.equal(active.expiringSoon, false);
    assert.equal(active.remainingMinutes, 45);
    assert.equal(active.formattedRemainingVi, 'Còn 45 phút');

    // 3. Trạng thái expiring_soon (còn 3 phút <= 5 phút)
    const expiringMinutes = computeGoogleSessionStatus({
      token: 'ya29.expiring',
      expiryMs: baseNow + 3 * 60 * 1000,
      hadPreviousSession: true,
      nowMs: baseNow
    });
    assert.equal(expiringMinutes.phase, 'expiring_soon');
    assert.equal(expiringMinutes.connected, true);
    assert.equal(expiringMinutes.expiringSoon, true);
    assert.equal(expiringMinutes.formattedRemainingVi, 'Còn ~3 phút');
    assert.ok(expiringMinutes.warningMessageVi?.includes('sắp hết hạn'));

    // 4. Trạng thái expiring_soon (còn 60 giây < 90 giây -> hiển thị theo giây)
    const expiringSeconds = computeGoogleSessionStatus({
      token: 'ya29.expiring_sec',
      expiryMs: baseNow + 60 * 1000,
      hadPreviousSession: true,
      nowMs: baseNow
    });
    assert.equal(expiringSeconds.phase, 'expiring_soon');
    assert.equal(expiringSeconds.formattedRemainingVi, 'Còn 60 giây');

    // 5. Trạng thái expired (còn <= 30 giây hoặc đã quá hạn sau khi từng kết nối)
    const expired = computeGoogleSessionStatus({
      token: 'ya29.expired',
      expiryMs: baseNow + 15 * 1000,
      hadPreviousSession: true,
      nowMs: baseNow
    });
    assert.equal(expired.phase, 'expired');
    assert.equal(expired.connected, false);
    assert.equal(expired.expiredAfterConnect, true);
    assert.ok(expired.warningMessageVi?.includes('Làm mới phiên'));

    // 6. Kiểm tra luồng thực tế: phiên đang ở trạng thái sắp hết hạn (180 giây) -> gọi refreshGoogleDriveSession() -> gia hạn lên 60 phút tại chỗ
    const phasesObserved: string[] = [];
    const unsub = subscribeGoogleSessionStatus((st) => {
      phasesObserved.push(st.phase);
    });

    setDriveAccessToken('ya29.short_lived_token', 180);
    const beforeRefresh = getGoogleSessionStatus();
    assert.equal(beforeRefresh.phase, 'expiring_soon');
    assert.equal(beforeRefresh.expiringSoon, true);

    const newToken = await refreshGoogleDriveSession();
    assert.equal(newToken, 'ya29.refreshed_in_place_token_60m');

    const afterRefresh = getGoogleSessionStatus();
    assert.equal(afterRefresh.phase, 'active');
    assert.equal(afterRefresh.connected, true);
    assert.equal(afterRefresh.expiringSoon, false);
    assert.ok(afterRefresh.remainingMinutes >= 59);
    assert.ok(phasesObserved.includes('expiring_soon'));
    assert.equal(phasesObserved[phasesObserved.length - 1], 'active');

    unsub();
    revokeCachedDriveToken();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U23 — computeGeminiDailyQuotaSummary tính toán chính xác chỉ báo hạn mức API Gemini (DAILY_RUN_LIMIT) cho Header và tab Cài đặt agent', async () => {
  const { computeGeminiDailyQuotaSummary } = await import('./contextBuilder');
  const fixedNow = new Date('2026-11-13T03:00:00.000Z');

  // 1. Trạng thái healthy (< 70%) và tự động gộp fallbackOutputs tạo trong ngày hôm nay
  const healthy = computeGeminiDailyQuotaSummary({
    dailyRunLimit: 30,
    todayUserRunsOverride: 4,
    fallbackOutputs: [
      {
        id: 'out_q1',
        ownerId: 'u1',
        channelId: 'ch_1',
        itemId: null,
        agentId: 'research',
        version: 1,
        status: 'approved',
        notes: '',
        inherited: false,
        result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] },
        createdAt: fixedNow.toISOString(),
        approvedAt: fixedNow.toISOString()
      }
    ],
    now: fixedNow
  });
  assert.equal(healthy.dailyRunLimit, 30);
  assert.equal(healthy.usedToday, 4);
  assert.equal(healthy.remainingToday, 26);
  assert.equal(healthy.usagePct, 13);
  assert.equal(healthy.level, 'healthy');
  assert.equal(healthy.isExhausted, false);
  assert.equal(healthy.labelVi, 'Trong ngưỡng an toàn');

  // 2. Trạng thái warning (70% - 89%) -> gợi ý bật Chế độ tiết kiệm khi economyMode = false
  const warning = computeGeminiDailyQuotaSummary({
    dailyRunLimit: 30,
    todayUserRunsOverride: 22,
    economyMode: false,
    now: fixedNow
  });
  assert.equal(warning.usedToday, 22);
  assert.equal(warning.remainingToday, 8);
  assert.equal(warning.usagePct, 73);
  assert.equal(warning.level, 'warning');
  assert.equal(warning.isExhausted, false);
  assert.equal(warning.labelVi, 'Sắp chạm hạn mức ngày');
  assert.ok(warning.recommendationVi.includes('Chế độ tiết kiệm'));

  // 3. Trạng thái critical sát trần (>= 90% nhưng chưa hết)
  const nearCap = computeGeminiDailyQuotaSummary({
    dailyRunLimit: 30,
    todayUserRunsOverride: 28,
    economyMode: false,
    now: fixedNow
  });
  assert.equal(nearCap.usedToday, 28);
  assert.equal(nearCap.remainingToday, 2);
  assert.equal(nearCap.usagePct, 93);
  assert.equal(nearCap.level, 'critical');
  assert.equal(nearCap.isExhausted, false);
  assert.equal(nearCap.labelVi, 'Sát trần hạn mức ngày');

  // 4. Trạng thái critical đã chạm trần (usedToday >= dailyRunLimit)
  const exhausted = computeGeminiDailyQuotaSummary({
    dailyRunLimit: 30,
    todayUserRunsOverride: 30,
    now: fixedNow
  });
  assert.equal(exhausted.usedToday, 30);
  assert.equal(exhausted.remainingToday, 0);
  assert.equal(exhausted.usagePct, 100);
  assert.equal(exhausted.barWidthPct, 100);
  assert.equal(exhausted.level, 'critical');
  assert.equal(exhausted.isExhausted, true);
  assert.equal(exhausted.labelVi, 'Đã chạm hạn mức ngày');
  assert.ok(exhausted.recommendationVi.includes('DAILY_RUN_LIMIT'));
});

test('U24 — Bền vững tài sản Media (Ảnh, Âm thanh, Video) sau khi F5 / Reload trang: khôi phục đầy đủ danh sách, Blob URL phát trực tiếp và hàng đợi Google Drive', async () => {
  const memLocal = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      }
    }
  };

  try {
    const {
      clearLocalMediaStoreForTest,
      enqueueDriveMediaUpload,
      getItemMediaAssets,
      getItemPreviewUrlsMap,
      hydrateItemMediaAssetsFromStorage,
      removeItemMediaAsset,
      simulateBrowserReloadMediaMemoryForTest,
      subscribeDriveUploadQueue
    } = await import('../services/driveUploadQueue');

    clearLocalMediaStoreForTest();

    const nowIso = new Date().toISOString();
    const channelId = 'ch_persist_media';
    const itemId = 'item_persist_day_1';

    // 1. Nhập 3 loại tài sản Media: Ảnh (cover_image), Âm thanh (master_voiceover), Video (scene_1_video)
    const imgBlob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
      type: 'image/png'
    });
    const audioBlob = new Blob([new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0])], {
      type: 'audio/wav'
    });
    const videoBlob = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], {
      type: 'video/mp4'
    });

    await enqueueDriveMediaUpload({
      asset: {
        id: 'asset_cover_1',
        ownerId: 'local',
        channelId,
        itemId,
        outputId: 'local_image_gen_1',
        agentId: 'image_gen',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        productionModeAtCreation: 'manual_all',
        fileName: 'cover.png',
        mimeType: 'image/png',
        sizeBytes: imgBlob.size,
        aspectRatio: '9:16',
        driveFileId: null,
        driveFolderId: null,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      blob: imgBlob,
      channelName: 'Kênh Test',
      day: 1,
      topic: 'Chủ đề 1'
    });

    await enqueueDriveMediaUpload({
      asset: {
        id: 'asset_voice_1',
        ownerId: 'local',
        channelId,
        itemId,
        outputId: 'local_video_gen_1',
        agentId: 'video_gen',
        sceneNumber: null,
        slotKey: 'master_voiceover',
        kind: 'audio',
        source: 'manual_imported',
        productionModeAtCreation: 'manual_all',
        fileName: 'voiceover.wav',
        mimeType: 'audio/wav',
        sizeBytes: audioBlob.size,
        durationSec: 12.5,
        aspectRatio: '9:16',
        driveFileId: null,
        driveFolderId: null,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      blob: audioBlob,
      channelName: 'Kênh Test',
      day: 1,
      topic: 'Chủ đề 1'
    });

    await enqueueDriveMediaUpload({
      asset: {
        id: 'asset_vid_1',
        ownerId: 'local',
        channelId,
        itemId,
        outputId: 'local_video_gen_1',
        agentId: 'video_gen',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        productionModeAtCreation: 'manual_all',
        fileName: 'scene1.mp4',
        mimeType: 'video/mp4',
        sizeBytes: videoBlob.size,
        aspectRatio: '9:16',
        driveFileId: null,
        driveFolderId: null,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      blob: videoBlob,
      channelName: 'Kênh Test',
      day: 1,
      topic: 'Chủ đề 1'
    });

    assert.equal(getItemMediaAssets(channelId, itemId).length, 3);

    // 2. Mô phỏng trình duyệt bị F5 / Reload: xóa sạch RAM và thu hồi toàn bộ Blob URL cũ
    simulateBrowserReloadMediaMemoryForTest();

    // 3. Ngay sau khi reload, getItemMediaAssets và hydrateItemMediaAssetsFromStorage phải khôi phục đủ cả 3 tài sản kèm Blob URL mới hợp lệ
    const restoredSync = getItemMediaAssets(channelId, itemId);
    assert.equal(
      restoredSync.length,
      3,
      'Danh sách 3 tài sản (Ảnh, Audio, Video) phải hiển thị ngay lập tức sau khi reload'
    );

    await hydrateItemMediaAssetsFromStorage(channelId, itemId);
    const restoredUrls = getItemPreviewUrlsMap(channelId, itemId);
    assert.ok(restoredUrls.cover_image?.startsWith('blob:'), 'Ảnh cover_image phải có Blob URL mới');
    assert.ok(
      restoredUrls.master_voiceover?.startsWith('blob:'),
      'Âm thanh master_voiceover phải có Blob URL mới'
    );
    assert.ok(
      restoredUrls.scene_1_video?.startsWith('blob:'),
      'Video scene_1_video phải có Blob URL mới'
    );

    // Kiểm tra hàng đợi Google Drive cũng được khôi phục sau reload
    let queuedCountAfterReload = 0;
    const unsubQueue = subscribeDriveUploadQueue((q) => {
      queuedCountAfterReload = q.length;
    });
    unsubQueue();
    assert.equal(queuedCountAfterReload, 3, 'Hàng đợi Google Drive phải giữ nguyên 3 tệp chưa đồng bộ sau reload');

    // 4. Xóa thử 1 tài sản (scene_1_video) -> reload lại -> chỉ còn 2 tài sản
    await removeItemMediaAsset(channelId, itemId, 'scene_1_video');
    assert.equal(getItemMediaAssets(channelId, itemId).length, 2);

    simulateBrowserReloadMediaMemoryForTest();
    const afterRemoveReload = getItemMediaAssets(channelId, itemId);
    assert.equal(afterRemoveReload.length, 2);
    assert.equal(afterRemoveReload.some((a) => a.slotKey === 'scene_1_video'), false);

    clearLocalMediaStoreForTest();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U25 — Phân bổ cây thư mục 4 tầng Google Drive (Dự án Kênh -> Ngày -> Loại File -> Tệp chuẩn hóa), cache Folder ID và tự động dọn bản cũ khi ghi đè cùng ô', async () => {
  const memLocal = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      }
    }
  };

  const createdFolders: Array<{ id: string; name: string; parentId: string | null }> = [];
  const uploadedFiles: Array<{ id: string; name: string; folderId: string }> = [];
  const trashedFileIds: string[] = [];
  let folderSearchCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    // 1. Tìm kiếm thư mục trên Google Drive
    if (urlStr.includes('/drive/v3/files?q=') && method === 'GET') {
      folderSearchCount += 1;
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 2. Tạo thư mục mới trên Google Drive
    if (urlStr === 'https://www.googleapis.com/drive/v3/files' && method === 'POST') {
      const bodyObj = JSON.parse(String(init?.body || '{}')) as {
        name: string;
        parents?: string[];
      };
      const id = `folder_${createdFolders.length + 1}_${bodyObj.name.replace(/\s+/g, '_')}`;
      createdFolders.push({
        id,
        name: bodyObj.name,
        parentId: bodyObj.parents?.[0] || null
      });
      return new Response(JSON.stringify({ id, name: bodyObj.name }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 3. Tải tệp multipart lên Google Drive
    if (urlStr.includes('/upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
      const blobBody = init?.body as Blob;
      const textContent = blobBody ? await blobBody.text() : '';
      const nameMatch = /"name":\s*"([^"]+)"/.exec(textContent);
      const parentMatch = /"parents":\s*\[\s*"([^"]+)"\s*\]/.exec(textContent);
      const fileName = nameMatch ? nameMatch[1] : `file_${uploadedFiles.length + 1}`;
      const folderId = parentMatch ? parentMatch[1] : 'unknown_folder';
      const fileId = `drive_file_${uploadedFiles.length + 1}`;
      uploadedFiles.push({ id: fileId, name: fileName, folderId });
      return new Response(
        JSON.stringify({
          id: fileId,
          name: fileName,
          size: '128',
          mimeType: 'application/octet-stream'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 4. Chuyển tệp cũ vào thùng rác khi ghi đè cùng slotKey
    if (urlStr.includes('/drive/v3/files/') && method === 'PATCH') {
      const idPart = urlStr.split('/drive/v3/files/')[1]?.split('?')[0] || '';
      trashedFileIds.push(decodeURIComponent(idPart));
      return new Response(JSON.stringify({ id: idPart, trashed: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const {
      buildDriveAssetHierarchyPreview,
      buildStandardizedDriveFileName,
      clearDriveFolderCacheForTest,
      ensureDriveFolderStructure,
      formatDriveDateFolderName,
      formatDriveDayFolderName,
      formatDriveProjectChannelFolderName,
      getDriveFolderStructure,
      registerChannelDriveName,
      resolveDriveFileTypeFolder,
      revokeCachedDriveToken,
      setDriveAccessToken,
      uploadBlobToGoogleDrive
    } = await import('../services/googleDriveService');
    const {
      buildChannelItemDriveSyncSummary,
      clearLocalMediaStoreForTest,
      enqueueDriveMediaUpload,
      getItemMediaAssets,
      syncChannelItemAssetsToDrive
    } = await import('../services/driveUploadQueue');

    clearLocalMediaStoreForTest();
    clearDriveFolderCacheForTest();
    setDriveAccessToken('token_drive_hierarchy_test', 3600);

    // 1. Kiểm tra chuẩn hóa tên thư mục theo cấu trúc `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` & tên file
    assert.equal(
      formatDriveProjectChannelFolderName('Kênh Sức Khỏe: Chủ Động / 2026'),
      'Kênh_Sức_Khỏe_Chủ_Động_2026'
    );
    assert.equal(
      formatDriveDateFolderName('2026-11-15T08:00:00.000Z'),
      '2026-11-15'
    );
    assert.equal(
      formatDriveDayFolderName(1, '2026-11-15'),
      '2026-11-15'
    );
    assert.equal(resolveDriveFileTypeFolder('image').key, '01_Hinh_Anh');
    assert.equal(resolveDriveFileTypeFolder('video').key, '02_Video_Canh_Quay');
    assert.equal(resolveDriveFileTypeFolder('audio').key, '03_Am_Thanh');
    assert.equal(resolveDriveFileTypeFolder('subtitle').key, '04_Phu_De_Va_Ban_Dung');
    assert.equal(resolveDriveFileTypeFolder('manifest').key, '04_Phu_De_Va_Ban_Dung');
    assert.equal(resolveDriveFileTypeFolder('video/mp4').key, '02_Video_Canh_Quay');
    assert.equal(resolveDriveFileTypeFolder('audio/wav').key, '03_Am_Thanh');

    // Kiểm tra hàm tiện ích getDriveFolderStructure(channelId, date)
    registerChannelDriveName('ch_drive_tree', 'Kênh Sức Khỏe');
    const folderStruct = getDriveFolderStructure('ch_drive_tree', '2026-11-15', 'video');
    assert.equal(folderStruct.channelFolderName, 'Kênh_Sức_Khỏe');
    assert.equal(folderStruct.dateFolderName, '2026-11-15');
    assert.equal(folderStruct.typeFolderKey, '02_Video_Canh_Quay');
    assert.equal(
      folderStruct.structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 02_Video_Canh_Quay'
    );
    assert.equal(
      folderStruct.fullDrivePath,
      'Channel Studio Assets / Kênh_Sức_Khỏe / 2026-11-15 / 02_Video_Canh_Quay'
    );
    assert.deepEqual(folderStruct.pathSegments, [
      'Kênh_Sức_Khỏe',
      '2026-11-15',
      '02_Video_Canh_Quay'
    ]);
    assert.equal(
      folderStruct.byFileType['01_Hinh_Anh'].structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 01_Hinh_Anh'
    );
    assert.equal(
      folderStruct.byFileType['03_Am_Thanh'].structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 03_Am_Thanh'
    );
    assert.equal(
      folderStruct.byFileType['04_Phu_De_Va_Ban_Dung'].structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 04_Phu_De_Va_Ban_Dung'
    );

    assert.equal(
      buildStandardizedDriveFileName({
        day: 1,
        slotKey: 'cover_image',
        originalFileName: 'anh_bia.png',
        kind: 'image'
      }),
      'Ngay01_cover_image_anh_bia.png'
    );
    assert.equal(
      buildStandardizedDriveFileName({
        day: 1,
        slotKey: 'subtitles_srt',
        originalFileName: 'day_1_subtitles_srt.srt',
        kind: 'subtitle'
      }),
      'Ngay01_subtitles_srt.srt'
    );

    const preview = buildDriveAssetHierarchyPreview({
      channelId: 'ch_drive_tree',
      channelName: 'Kênh Sức Khỏe',
      date: '2026-11-15',
      day: 2,
      topic: 'Dinh Dưỡng',
      kind: 'video',
      slotKey: 'scene_1_video',
      originalFileName: 'flow_clip.mp4'
    });
    assert.equal(
      preview.structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 02_Video_Canh_Quay'
    );
    assert.equal(
      preview.relativePath,
      'Channel Studio Assets / Kênh_Sức_Khỏe / 2026-11-15 / 02_Video_Canh_Quay / Ngay02_scene_1_video_flow_clip.mp4'
    );

    // 2. Nhập 4 tệp thuộc 4 nhóm loại file khác nhau vào ngày 2026-11-15 của Kênh Sức Khỏe
    const targetDate = '2026-11-15';
    const nowIso = '2026-11-15T09:30:00.000Z';
    const channelId = 'ch_drive_tree';
    const itemId = 'item_day_1';
    const channelName = 'Kênh Sức Khỏe';
    const topic = 'Thói Quen Tốt';

    const sampleDefs = [
      {
        id: 'a_img_1',
        slotKey: 'cover_image',
        kind: 'image' as const,
        fileName: 'bia_chinh.png',
        mimeType: 'image/png'
      },
      {
        id: 'a_vid_1',
        slotKey: 'scene_1_video',
        kind: 'video' as const,
        fileName: 'canh_1.mp4',
        mimeType: 'video/mp4'
      },
      {
        id: 'a_aud_1',
        slotKey: 'master_voiceover',
        kind: 'audio' as const,
        fileName: 'giong_doc.wav',
        mimeType: 'audio/wav'
      },
      {
        id: 'a_srt_1',
        slotKey: 'subtitles_srt',
        kind: 'subtitle' as const,
        fileName: 'day_1_subtitles.srt',
        mimeType: 'text/plain'
      }
    ];

    for (const d of sampleDefs) {
      await enqueueDriveMediaUpload({
        asset: {
          id: d.id,
          ownerId: 'local',
          channelId,
          itemId,
          outputId: 'local_out_1',
          agentId: 'video_gen',
          sceneNumber: 1,
          slotKey: d.slotKey,
          kind: d.kind,
          source: 'manual_imported',
          productionModeAtCreation: 'manual_all',
          fileName: d.fileName,
          mimeType: d.mimeType,
          sizeBytes: 16,
          driveFileId: null,
          driveFolderId: null,
          driveWebViewLink: null,
          driveSyncStatus: 'local_only',
          createdAt: nowIso,
          updatedAt: nowIso
        },
        blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: d.mimeType }),
        channelName,
        date: targetDate,
        day: 1,
        topic
      });
    }

    // Kiểm tra bảng tổng hợp trước khi đồng bộ
    const beforeSyncSummary = buildChannelItemDriveSyncSummary({
      assets: getItemMediaAssets(channelId, itemId),
      channelId,
      channelName,
      date: targetDate,
      day: 1,
      topic
    });
    assert.equal(beforeSyncSummary.channelFolderName, 'Kênh_Sức_Khỏe');
    assert.equal(beforeSyncSummary.dateFolderName, '2026-11-15');
    assert.equal(beforeSyncSummary.totalCount, 4);
    assert.equal(beforeSyncSummary.syncedCount, 0);
    assert.equal(beforeSyncSummary.pendingCount, 4);
    assert.equal(beforeSyncSummary.allSynced, false);
    assert.equal(beforeSyncSummary.folders.length, 4);
    assert.equal(beforeSyncSummary.folders[0].meta.key, '01_Hinh_Anh');
    assert.equal(
      beforeSyncSummary.folders[0].structurePath,
      'Kênh_Sức_Khỏe / 2026-11-15 / 01_Hinh_Anh'
    );
    assert.equal(beforeSyncSummary.folders[0].totalCount, 1);
    assert.equal(beforeSyncSummary.folders[1].meta.key, '02_Video_Canh_Quay');
    assert.equal(beforeSyncSummary.folders[1].totalCount, 1);
    assert.equal(beforeSyncSummary.folders[2].meta.key, '03_Am_Thanh');
    assert.equal(beforeSyncSummary.folders[2].totalCount, 1);
    assert.equal(beforeSyncSummary.folders[3].meta.key, '04_Phu_De_Va_Ban_Dung');
    assert.equal(beforeSyncSummary.folders[3].totalCount, 1);

    // 3. Thực thi đồng bộ toàn bộ lên Google Drive
    const syncRes = await syncChannelItemAssetsToDrive({
      channelId,
      itemId,
      channelName,
      date: targetDate,
      day: 1,
      topic
    });
    assert.equal(syncRes.syncedCount, 4);
    assert.equal(syncRes.failedCount, 0);
    assert.ok(syncRes.channelFolderId);
    assert.ok(syncRes.dayFolderId);

    // Kiểm tra cây thư mục được tạo đúng thứ tự cha - con:
    // Root (Channel Studio Assets) -> Channel (Kênh_Sức_Khỏe) -> Date (2026-11-15) -> 4 thư mục Loại_Tệp
    const rootFolder = createdFolders.find((f) => f.name === 'Channel Studio Assets');
    const channelFolder = createdFolders.find((f) => f.name === 'Kênh_Sức_Khỏe');
    const dayFolder = createdFolders.find((f) => f.name === '2026-11-15');
    const imgTypeFolder = createdFolders.find((f) => f.name === '01_Hinh_Anh');
    const vidTypeFolder = createdFolders.find((f) => f.name === '02_Video_Canh_Quay');
    const audTypeFolder = createdFolders.find((f) => f.name === '03_Am_Thanh');
    const srtTypeFolder = createdFolders.find((f) => f.name === '04_Phu_De_Va_Ban_Dung');

    assert.ok(rootFolder);
    assert.equal(channelFolder?.parentId, rootFolder?.id);
    assert.equal(dayFolder?.parentId, channelFolder?.id);
    assert.equal(imgTypeFolder?.parentId, dayFolder?.id);
    assert.equal(vidTypeFolder?.parentId, dayFolder?.id);
    assert.equal(audTypeFolder?.parentId, dayFolder?.id);
    assert.equal(srtTypeFolder?.parentId, dayFolder?.id);

    // Nhờ cache Folder ID, tổng số thư mục tạo ra đúng bằng 7 (1 Root + 1 Kênh + 1 Ngày + 4 Loại tệp), không bị truy vấn lặp
    assert.equal(createdFolders.length, 7);
    assert.equal(folderSearchCount, 7);

    // Kiểm tra từng file đã nằm đúng trong thư mục loại file tương ứng kèm tên chuẩn hóa
    assert.equal(uploadedFiles.length, 4);
    assert.ok(
      uploadedFiles.some(
        (u) => u.folderId === imgTypeFolder?.id && u.name === 'Ngay01_cover_image_bia_chinh.png'
      )
    );
    assert.ok(
      uploadedFiles.some(
        (u) => u.folderId === vidTypeFolder?.id && u.name === 'Ngay01_scene_1_video_canh_1.mp4'
      )
    );
    assert.ok(
      uploadedFiles.some(
        (u) =>
          u.folderId === audTypeFolder?.id && u.name === 'Ngay01_master_voiceover_giong_doc.wav'
      )
    );
    assert.ok(
      uploadedFiles.some(
        (u) =>
          u.folderId === srtTypeFolder?.id &&
          u.name === 'Ngay01_subtitles_srt_day_1_subtitles.srt'
      )
    );

    // Kiểm tra trạng thái sau đồng bộ đạt 100%
    const afterSyncSummary = buildChannelItemDriveSyncSummary({
      assets: getItemMediaAssets(channelId, itemId),
      channelId,
      channelName,
      date: targetDate,
      day: 1,
      topic
    });
    assert.equal(afterSyncSummary.allSynced, true);
    assert.equal(afterSyncSummary.syncedCount, 4);
    assert.equal(afterSyncSummary.pendingCount, 0);
    assert.ok(afterSyncSummary.channelFolderWebViewLink?.includes(channelFolder!.id));
    assert.ok(afterSyncSummary.dayFolderWebViewLink?.includes(dayFolder!.id));

    // 4. Kiểm tra khi cập nhật lại cùng ô `cover_image` -> bản cũ được chuyển vào thùng rác để tránh trùng lặp
    const firstCoverDriveFileId = afterSyncSummary.folders[0].assets[0].driveFileId;
    assert.ok(firstCoverDriveFileId);

    await enqueueDriveMediaUpload({
      asset: {
        id: 'a_img_1_v2',
        ownerId: 'local',
        channelId,
        itemId,
        outputId: 'local_out_1',
        agentId: 'image_gen',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'canvas_composite',
        productionModeAtCreation: 'manual_all',
        fileName: 'cover_image_vi_overlay.png',
        mimeType: 'image/png',
        sizeBytes: 32,
        driveFileId: firstCoverDriveFileId,
        driveFolderId: imgTypeFolder!.id,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      blob: new Blob([new Uint8Array([9, 9, 9, 9])], { type: 'image/png' }),
      channelName,
      date: targetDate,
      day: 1,
      topic,
      syncImmediately: true
    });

    // Không cần tìm kiếm hay tạo lại thư mục nào vì đã có trong Folder ID Cache!
    assert.equal(folderSearchCount, 7, 'Cache Folder ID phải ngăn truy vấn lặp lại các thư mục đã biết');
    assert.ok(
      trashedFileIds.includes(firstCoverDriveFileId!),
      'File cũ của cùng ô cover_image phải được tự động chuyển vào thùng rác để tránh rác trùng lặp'
    );

    // 5. Kiểm tra uploadBlobToGoogleDrive tự động gọi ensureDriveFolderStructure khi chưa truyền folderId
    const directUploadRes = await uploadBlobToGoogleDrive({
      blob: new Blob([new Uint8Array([7, 8, 9])], { type: 'audio/mp3' }),
      fileName: 'direct_bgm.mp3',
      mimeType: 'audio/mp3',
      channelId: 'ch_drive_tree',
      date: '2026-11-16',
      fileType: 'audio'
    });
    const nextDayFolder = createdFolders.find((f) => f.name === '2026-11-16');
    const nextDayAudioFolder = createdFolders.find(
      (f) => f.name === '03_Am_Thanh' && f.parentId === nextDayFolder?.id
    );
    assert.ok(nextDayFolder, 'Phải tự động tạo thư mục ngày 2026-11-16');
    assert.ok(nextDayAudioFolder, 'Phải tự động tạo thư mục 03_Am_Thanh dưới ngày 2026-11-16');
    assert.equal(directUploadRes.folderId, nextDayAudioFolder?.id);

    const ensuredHierarchy = await ensureDriveFolderStructure({
      channelId: 'ch_drive_tree',
      date: '2026-11-16',
      fileType: 'audio'
    });
    assert.equal(ensuredHierarchy.typeFolderId, nextDayAudioFolder?.id);
    assert.equal(
      ensuredHierarchy.structurePath,
      'Kênh_Sức_Khỏe / 2026-11-16 / 03_Am_Thanh'
    );

    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
    clearLocalMediaStoreForTest();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U26 — buildChannelDriveStructureOverview tổng hợp chính xác cấu trúc thư mục Google Drive của kênh cho tab Pipeline & Calendar', async () => {
  const {
    buildChannelDriveStructureOverview,
    clearLocalMediaStoreForTest,
    enqueueDriveMediaUpload,
    subscribeChannelMediaAssets
  } = await import('../services/driveUploadQueue');
  const { clearDriveFolderCacheForTest } = await import('../services/googleDriveService');

  clearLocalMediaStoreForTest();
  clearDriveFolderCacheForTest();

  let latestChannelAssetsCount = 0;
  const unsub = subscribeChannelMediaAssets('ch_overview_1', (assets) => {
    latestChannelAssetsCount = assets.length;
  });

  try {
    // 1. Khi kênh chưa có tệp nào, vẫn trả về đầy đủ 4 thư mục Loại_Tệp và đường dẫn chuẩn
    const emptyOverview = buildChannelDriveStructureOverview({
      channelId: 'ch_overview_1',
      channelName: 'Kênh Đầu Tư Thông Minh',
      referenceDate: '2026-11-20T10:00:00.000Z',
      calendarItems: [
        {
          id: 'item_1',
          day: 1,
          topic: 'Quản lý tài chính cá nhân',
          createdAt: '2026-11-20T10:00:00.000Z'
        },
        {
          id: 'item_2',
          day: 2,
          topic: 'Lãi suất kép',
          createdAt: '2026-11-21T10:00:00.000Z'
        }
      ]
    });

    assert.equal(emptyOverview.rootFolderName, 'Channel Studio Assets');
    assert.equal(emptyOverview.channelFolderName, 'Kênh_Đầu_Tư_Thông_Minh');
    assert.equal(emptyOverview.activeDateFolderName, '2026-11-20');
    assert.equal(
      emptyOverview.structureFormula,
      'Kênh_Đầu_Tư_Thông_Minh / 2026-11-20 / Loại_Tệp'
    );
    assert.equal(emptyOverview.totalAssetsCount, 0);
    assert.equal(emptyOverview.typeFolders.length, 4);
    assert.equal(
      emptyOverview.typeFolders[0].structurePath,
      'Kênh_Đầu_Tư_Thông_Minh / 2026-11-20 / 01_Hinh_Anh'
    );
    assert.equal(emptyOverview.dateFolders.length, 2);
    assert.equal(emptyOverview.dateFolders[0].dateFolderName, '2026-11-20');
    assert.equal(emptyOverview.dateFolders[1].dateFolderName, '2026-11-21');

    // 2. Khi thêm tệp vào các ngày của kênh, subscribeChannelMediaAssets và buildChannelDriveStructureOverview tự động cập nhật
    await enqueueDriveMediaUpload({
      asset: {
        id: 'ov_img_1',
        ownerId: 'local',
        channelId: 'ch_overview_1',
        itemId: 'item_1',
        outputId: 'out_1',
        agentId: 'image_gen',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        productionModeAtCreation: 'manual_all',
        fileName: 'cover_dau_tu.png',
        mimeType: 'image/png',
        sizeBytes: 64,
        driveFileId: 'drive_f_1',
        driveFolderId: 'drive_folder_img_1',
        driveChannelFolderId: 'drive_ch_folder_1',
        driveDayFolderId: 'drive_day_folder_1',
        driveWebViewLink: 'https://drive.google.com/file/d/drive_f_1/view',
        driveSyncStatus: 'synced',
        createdAt: '2026-11-20T10:05:00.000Z',
        updatedAt: '2026-11-20T10:05:00.000Z'
      },
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      channelName: 'Kênh Đầu Tư Thông Minh',
      date: '2026-11-20',
      day: 1,
      topic: 'Quản lý tài chính cá nhân'
    });

    await enqueueDriveMediaUpload({
      asset: {
        id: 'ov_vid_2',
        ownerId: 'local',
        channelId: 'ch_overview_1',
        itemId: 'item_2',
        outputId: 'out_2',
        agentId: 'video_gen',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        productionModeAtCreation: 'manual_all',
        fileName: 'clip_lai_kep.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 128,
        driveFileId: null,
        driveFolderId: null,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        createdAt: '2026-11-21T10:05:00.000Z',
        updatedAt: '2026-11-21T10:05:00.000Z'
      },
      blob: new Blob([new Uint8Array([4, 5, 6])], { type: 'video/mp4' }),
      channelName: 'Kênh Đầu Tư Thông Minh',
      date: '2026-11-21',
      day: 2,
      topic: 'Lãi suất kép'
    });

    assert.equal(latestChannelAssetsCount, 2);

    const populatedOverview = buildChannelDriveStructureOverview({
      channelId: 'ch_overview_1',
      channelName: 'Kênh Đầu Tư Thông Minh',
      referenceDate: '2026-11-20'
    });

    assert.equal(populatedOverview.totalAssetsCount, 2);
    assert.equal(populatedOverview.syncedCount, 1);
    assert.equal(populatedOverview.pendingCount, 1);
    assert.equal(populatedOverview.allSynced, false);
    assert.equal(populatedOverview.channelFolderId, 'drive_ch_folder_1');
    assert.ok(
      populatedOverview.channelFolderWebViewLink?.includes('drive_ch_folder_1')
    );
    assert.equal(populatedOverview.typeFolders[0].totalCount, 1);
    assert.equal(populatedOverview.typeFolders[0].syncedCount, 1);
    assert.equal(populatedOverview.typeFolders[1].totalCount, 1);
    assert.equal(populatedOverview.typeFolders[1].pendingCount, 1);
  } finally {
    unsub();
    clearLocalMediaStoreForTest();
    clearDriveFolderCacheForTest();
  }
});

test('U27 — Tự động gán nhãn (metadata) và tiền tố trạng thái nội dung (01_Idea, 02_Draft, 03_Final) cho các thư mục con trong cấu trúc Google Drive', async () => {
  const {
    resolveDriveContentStatusMeta,
    formatDriveSubfolderWithStatusPrefix,
    buildDriveSubfolderMetadata,
    getDriveFolderStructure,
    ensureDriveFolderStructure,
    updateDriveFolderStatusMetadata,
    setDriveAccessToken,
    revokeCachedDriveToken,
    clearDriveFolderCacheForTest
  } = await import('../services/googleDriveService');

  // 1. Kiểm tra ánh xạ trạng thái nội dung -> tiền tố chuẩn (01_Idea, 02_Draft, 03_Final)
  assert.equal(resolveDriveContentStatusMeta('idea').prefix, '01_Idea');
  assert.equal(resolveDriveContentStatusMeta('01_Idea').stage, 'idea');
  assert.equal(resolveDriveContentStatusMeta(undefined).prefix, '01_Idea');
  assert.equal(resolveDriveContentStatusMeta('in_progress').prefix, '02_Draft');
  assert.equal(resolveDriveContentStatusMeta('awaiting_approval').prefix, '02_Draft');
  assert.equal(resolveDriveContentStatusMeta('draft').prefix, '02_Draft');
  assert.equal(resolveDriveContentStatusMeta('ready').prefix, '03_Final');
  assert.equal(resolveDriveContentStatusMeta('published').prefix, '03_Final');
  assert.equal(resolveDriveContentStatusMeta('approved').prefix, '03_Final');

  // 2. Kiểm tra chuẩn hóa tiền tố vào tên thư mục con mà không bị nhân đôi tiền tố
  assert.equal(
    formatDriveSubfolderWithStatusPrefix('01_Hinh_Anh', 'idea'),
    '01_Idea_01_Hinh_Anh'
  );
  assert.equal(
    formatDriveSubfolderWithStatusPrefix('01_Idea_01_Hinh_Anh', 'ready'),
    '03_Final_01_Hinh_Anh'
  );
  assert.equal(
    formatDriveSubfolderWithStatusPrefix('2026-11-25', 'in_progress'),
    '02_Draft_2026-11-25'
  );

  // 3. Kiểm tra hàm buildDriveSubfolderMetadata sinh đầy đủ appProperties & description
  const subMeta = buildDriveSubfolderMetadata({
    channelId: 'ch_meta_01',
    channelFolderName: 'Kênh_Tài_Chính_Số',
    dateFolderName: '2026-11-25',
    folderName: '02_Video_Canh_Quay',
    folderRole: 'file_type',
    fileTypeKey: '02_Video_Canh_Quay',
    contentStatus: 'ready',
    day: 5,
    topic: 'Đầu tư ETF dài hạn'
  });
  assert.equal(subMeta.statusPrefix, '03_Final');
  assert.equal(subMeta.statusStage, 'final');
  assert.equal(subMeta.prefixedFolderName, '03_Final_02_Video_Canh_Quay');
  assert.equal(subMeta.appProperties.studioApp, 'ChannelStudio');
  assert.equal(subMeta.appProperties.statusPrefix, '03_Final');
  assert.equal(subMeta.appProperties.statusStage, 'final');
  assert.equal(subMeta.appProperties.folderRole, 'file_type');
  assert.equal(subMeta.appProperties.fileTypeKey, '02_Video_Canh_Quay');
  assert.equal(subMeta.appProperties.calendarDay, '5');
  assert.ok(subMeta.description.includes('[03_Final]'));
  assert.ok(subMeta.description.includes('Đầu tư ETF dài hạn'));

  // 4. Kiểm tra getDriveFolderStructure trả về statusPrefix, prefixedTypeFolderName, statusPrefixedStructurePath và metadata
  const struct = getDriveFolderStructure('Kênh_Tài_Chính_Số', '2026-11-25', {
    fileType: 'image',
    contentStatus: 'idea',
    useStatusPrefixInFolderName: true,
    day: 1,
    topic: 'Tự do tài chính'
  });
  assert.equal(struct.statusPrefix, '01_Idea');
  assert.equal(struct.prefixedDateFolderName, '01_Idea_2026-11-25');
  assert.equal(struct.prefixedTypeFolderName, '01_Idea_01_Hinh_Anh');
  assert.equal(
    struct.structurePath,
    'Kênh_Tài_Chính_Số / 2026-11-25 / 01_Idea_01_Hinh_Anh'
  );
  assert.equal(
    struct.statusPrefixedStructurePath,
    'Kênh_Tài_Chính_Số / 2026-11-25 / 01_Idea_01_Hinh_Anh'
  );
  assert.equal(struct.folderMetadata.appProperties.statusPrefix, '01_Idea');
  assert.equal(
    struct.byFileType['02_Video_Canh_Quay'].prefixedTypeFolderName,
    '01_Idea_02_Video_Canh_Quay'
  );

  // 5. Kiểm tra ensureDriveFolderStructure tự động đính kèm description + appProperties khi tạo thư mục trên Google Drive API
  //    và updateDriveFolderStatusMetadata gửi PATCH cập nhật nhãn trạng thái
  const prevFetch = globalThis.fetch;
  const createdPayloads: Array<{
    name: string;
    description?: string;
    appProperties?: Record<string, string>;
  }> = [];
  const patchedPayloads: Array<{
    url: string;
    body: {
      name?: string;
      description?: string;
      appProperties?: Record<string, string>;
    };
  }> = [];

  clearDriveFolderCacheForTest();
  setDriveAccessToken('ya29.test_metadata_token', 3600);

  let folderSeq = 1;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }
    if (method === 'POST' && url.includes('googleapis.com/drive/v3/files')) {
      const body = JSON.parse(String(init?.body || '{}'));
      createdPayloads.push(body);
      const id = `meta_folder_${folderSeq++}`;
      return new Response(
        JSON.stringify({
          id,
          name: body.name,
          webViewLink: `https://drive.google.com/drive/folders/${id}`
        }),
        { status: 200 }
      );
    }
    if (method === 'PATCH' && url.includes('googleapis.com/drive/v3/files/')) {
      const body = JSON.parse(String(init?.body || '{}'));
      patchedPayloads.push({ url, body });
      return new Response(
        JSON.stringify({
          id: 'meta_folder_4',
          name: body.name || '03_Final_01_Hinh_Anh',
          description: body.description,
          appProperties: body.appProperties
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const ensured = await ensureDriveFolderStructure({
      channelId: 'ch_meta_01',
      channelName: 'Kênh Tài Chính Số',
      date: '2026-11-25',
      fileType: 'image',
      contentStatus: 'in_progress',
      useStatusPrefixInFolderName: true,
      day: 3,
      topic: 'Quỹ dự phòng khẩn cấp'
    });

    assert.equal(ensured.statusPrefix, '02_Draft');
    assert.equal(ensured.prefixedTypeFolderName, '02_Draft_01_Hinh_Anh');
    assert.equal(createdPayloads.length, 4);

    const createdTypeFolder = createdPayloads[3];
    assert.equal(createdTypeFolder.name, '02_Draft_01_Hinh_Anh');
    assert.equal(createdTypeFolder.appProperties?.statusPrefix, '02_Draft');
    assert.equal(createdTypeFolder.appProperties?.statusStage, 'draft');
    assert.equal(createdTypeFolder.appProperties?.folderRole, 'file_type');
    assert.ok(createdTypeFolder.description?.includes('[02_Draft]'));

    const updated = await updateDriveFolderStatusMetadata({
      folderId: ensured.typeFolderId,
      newFolderName: '03_Final_01_Hinh_Anh',
      contentStatus: 'published',
      channelId: 'ch_meta_01',
      channelFolderName: ensured.channelFolderName,
      dateFolderName: ensured.dateFolderName,
      folderRole: 'file_type',
      fileTypeKey: '01_Hinh_Anh'
    });

    assert.equal(updated.statusPrefix, '03_Final');
    assert.equal(updated.name, '03_Final_01_Hinh_Anh');
    assert.equal(patchedPayloads.length, 1);
    assert.equal(patchedPayloads[0].body.name, '03_Final_01_Hinh_Anh');
    assert.equal(patchedPayloads[0].body.appProperties?.statusPrefix, '03_Final');
  } finally {
    globalThis.fetch = prevFetch;
    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
  }
});

test('U28 — Bật/tắt quy ước đặt tên tiền tố Metadata (01_, 02_, 03_) cho thư mục Google Drive trong Hồ sơ Kênh & Nền tảng', async () => {
  const {
    stripDriveMetadataPrefixes,
    isDriveMetadataPrefixEnabled,
    setDriveMetadataPrefixEnabled,
    subscribeDriveMetadataPrefixPreference,
    resetDriveMetadataPrefixPreferenceForTest,
    getDriveFolderStructure,
    ensureDriveFolderStructure,
    setDriveAccessToken,
    revokeCachedDriveToken,
    clearDriveFolderCacheForTest
  } = await import('../services/googleDriveService');
  const { buildChannelDriveStructureOverview } = await import(
    '../services/driveUploadQueue'
  );

  resetDriveMetadataPrefixPreferenceForTest();

  // 1. Kiểm tra stripDriveMetadataPrefixes gỡ đúng '01_', '02_', '03_', '04_' và tiền tố trạng thái
  assert.equal(stripDriveMetadataPrefixes('01_Hinh_Anh'), 'Hinh_Anh');
  assert.equal(stripDriveMetadataPrefixes('02_Video_Canh_Quay'), 'Video_Canh_Quay');
  assert.equal(stripDriveMetadataPrefixes('03_Am_Thanh'), 'Am_Thanh');
  assert.equal(stripDriveMetadataPrefixes('04_Phu_De_Va_Ban_Dung'), 'Phu_De_Va_Ban_Dung');
  assert.equal(stripDriveMetadataPrefixes('01_Idea_01_Hinh_Anh'), 'Hinh_Anh');
  assert.equal(stripDriveMetadataPrefixes('03_Final_02_Video_Canh_Quay'), 'Video_Canh_Quay');
  assert.equal(stripDriveMetadataPrefixes('02_Draft_2026-11-28'), '2026-11-28');

  // 2. Mặc định bật tiền tố ('01_', '02_', '03_') = true
  assert.equal(isDriveMetadataPrefixEnabled('ch_pref_test'), true);

  const observedEvents: Array<{ enabled: boolean; channelId?: string | null }> = [];
  const unsub = subscribeDriveMetadataPrefixPreference((enabled, channelId) => {
    observedEvents.push({ enabled, channelId });
  });

  // 3. Tắt tiền tố ('01_', '02_', '03_') -> đồng bộ ngay sang getDriveFolderStructure & buildChannelDriveStructureOverview
  setDriveMetadataPrefixEnabled(false, 'ch_pref_test');
  assert.equal(isDriveMetadataPrefixEnabled('ch_pref_test'), false);
  assert.equal(observedEvents.length, 1);
  assert.equal(observedEvents[0].enabled, false);

  const unprefixedStruct = getDriveFolderStructure('ch_pref_test', '2026-11-28', {
    channelName: 'Kênh Công Nghệ',
    fileType: 'video',
    contentStatus: 'ready'
  });
  assert.equal(unprefixedStruct.enableMetadataPrefix, false);
  assert.equal(unprefixedStruct.prefixedDateFolderName, '2026-11-28');
  assert.equal(unprefixedStruct.prefixedTypeFolderName, 'Video_Canh_Quay');
  assert.equal(
    unprefixedStruct.structurePath,
    'Kênh_Công_Nghệ / 2026-11-28 / Video_Canh_Quay'
  );
  assert.equal(
    unprefixedStruct.byFileType['01_Hinh_Anh'].prefixedTypeFolderName,
    'Hinh_Anh'
  );
  assert.equal(
    unprefixedStruct.byFileType['03_Am_Thanh'].prefixedTypeFolderName,
    'Am_Thanh'
  );
  assert.equal(
    unprefixedStruct.folderMetadata.appProperties.prefixConvention,
    'unprefixed'
  );

  const unprefixedOverview = buildChannelDriveStructureOverview({
    channelId: 'ch_pref_test',
    channelName: 'Kênh Công Nghệ',
    referenceDate: '2026-11-28',
    contentStatus: '02_Draft'
  });
  assert.equal(unprefixedOverview.enableMetadataPrefix, false);
  assert.equal(unprefixedOverview.typeFolders[0].prefixedTypeFolderName, 'Hinh_Anh');
  assert.equal(unprefixedOverview.typeFolders[1].prefixedTypeFolderName, 'Video_Canh_Quay');
  assert.equal(
    unprefixedOverview.statusPrefixedFormula,
    'Kênh_Công_Nghệ / 2026-11-28 / Loại_Tệp'
  );

  // 4. Kiểm tra ensureDriveFolderStructure tạo thư mục không tiền tố trên Google Drive khi tắt cài đặt
  const prevFetch = globalThis.fetch;
  const createdNames: string[] = [];
  clearDriveFolderCacheForTest();
  setDriveAccessToken('ya29.test_unprefixed_token', 3600);

  let seq = 1;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }
    if (method === 'POST' && url.includes('googleapis.com/drive/v3/files')) {
      const body = JSON.parse(String(init?.body || '{}'));
      createdNames.push(body.name);
      const id = `unpref_folder_${seq++}`;
      return new Response(JSON.stringify({ id, name: body.name }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const ensuredUnprefixed = await ensureDriveFolderStructure({
      channelId: 'ch_pref_test',
      channelName: 'Kênh Công Nghệ',
      date: '2026-11-28',
      fileType: 'audio',
      contentStatus: '03_Final'
    });
    assert.equal(ensuredUnprefixed.enableMetadataPrefix, false);
    assert.equal(ensuredUnprefixed.prefixedTypeFolderName, 'Am_Thanh');
    assert.deepEqual(createdNames, [
      'Channel Studio Assets',
      'Kênh_Công_Nghệ',
      '2026-11-28',
      'Am_Thanh'
    ]);

    // 5. Bật lại tiền tố ('01_', '02_', '03_')
    setDriveMetadataPrefixEnabled(true, 'ch_pref_test');
    assert.equal(isDriveMetadataPrefixEnabled('ch_pref_test'), true);
    const reEnabledStruct = getDriveFolderStructure('ch_pref_test', '2026-11-28', {
      channelName: 'Kênh Công Nghệ',
      fileType: 'audio',
      contentStatus: '03_Final'
    });
    assert.equal(reEnabledStruct.enableMetadataPrefix, true);
    assert.equal(reEnabledStruct.prefixedTypeFolderName, '03_Final_03_Am_Thanh');
  } finally {
    unsub();
    globalThis.fetch = prevFetch;
    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
    resetDriveMetadataPrefixPreferenceForTest();
  }
});

test('U29 — getDriveFolderStructure kết hợp cài đặt tiền tố Metadata (01_, 02_, 03_) theo loại nội dung (01_Idea, 02_Draft, 03_Final vs Idea, Draft, Final)', async () => {
  const {
    formatDriveContentTypeFolderName,
    getDriveFolderStructure,
    setDriveMetadataPrefixEnabled,
    resetDriveMetadataPrefixPreferenceForTest
  } = await import('../services/googleDriveService');

  resetDriveMetadataPrefixPreferenceForTest();

  // 1. Kiểm tra formatDriveContentTypeFolderName khi bật (true) và tắt (false) tiền tố metadata
  assert.equal(formatDriveContentTypeFolderName('Idea', true), '01_Idea');
  assert.equal(formatDriveContentTypeFolderName('Draft', true), '02_Draft');
  assert.equal(formatDriveContentTypeFolderName('Final', true), '03_Final');
  assert.equal(formatDriveContentTypeFolderName('in_progress', true), '02_Draft');
  assert.equal(formatDriveContentTypeFolderName('ready', true), '03_Final');

  assert.equal(formatDriveContentTypeFolderName('Idea', false), 'Idea');
  assert.equal(formatDriveContentTypeFolderName('Draft', false), 'Draft');
  assert.equal(formatDriveContentTypeFolderName('Final', false), 'Final');
  assert.equal(formatDriveContentTypeFolderName('01_Idea', false), 'Idea');
  assert.equal(formatDriveContentTypeFolderName('02_Draft', false), 'Draft');
  assert.equal(formatDriveContentTypeFolderName('03_Final', false), 'Final');

  // 2. Khi bật Metadata Prefix (mặc định = true): getDriveFolderStructure tự động ghép '01_', '02_', '03_'
  //    vào tên thư mục dựa trên loại nội dung ('01_Idea', '02_Draft', '03_Final')
  const ideaEnabled = getDriveFolderStructure('Kênh_Đầu_Tư', '2026-12-01', 'Idea');
  assert.equal(ideaEnabled.enableMetadataPrefix, true);
  assert.equal(ideaEnabled.contentTypeBaseFolderName, 'Idea');
  assert.equal(ideaEnabled.contentTypeNumericPrefix, '01_');
  assert.equal(ideaEnabled.contentTypeFolderName, '01_Idea');
  assert.equal(ideaEnabled.typeFolderName, '01_Idea');
  assert.equal(ideaEnabled.prefixedTypeFolderName, '01_Idea');
  assert.equal(ideaEnabled.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / 01_Idea');
  assert.equal(ideaEnabled.contentTypeStructurePath, 'Kênh_Đầu_Tư / 2026-12-01 / 01_Idea');
  assert.deepEqual(ideaEnabled.pathSegments, ['Kênh_Đầu_Tư', '2026-12-01', '01_Idea']);

  const draftEnabled = getDriveFolderStructure('Kênh_Đầu_Tư', '2026-12-01', {
    contentType: 'Draft',
    enableMetadataPrefix: true
  });
  assert.equal(draftEnabled.contentTypeNumericPrefix, '02_');
  assert.equal(draftEnabled.contentTypeFolderName, '02_Draft');
  assert.equal(draftEnabled.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / 02_Draft');

  const finalEnabled = getDriveFolderStructure('Kênh_Đầu_Tư', '2026-12-01', 'Final', true);
  assert.equal(finalEnabled.contentTypeNumericPrefix, '03_');
  assert.equal(finalEnabled.contentTypeFolderName, '03_Final');
  assert.equal(finalEnabled.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / 03_Final');

  // Kiểm tra bảng byContentType khi bật tiền tố
  assert.equal(finalEnabled.byContentType.idea.folderName, '01_Idea');
  assert.equal(finalEnabled.byContentType.draft.folderName, '02_Draft');
  assert.equal(finalEnabled.byContentType.final.folderName, '03_Final');

  // 3. Khi tắt Metadata Prefix (qua tham số hoặc qua setDriveMetadataPrefixEnabled(false)):
  //    loại bỏ '01_', '02_', '03_' -> trả về 'Idea', 'Draft', 'Final'
  const ideaDisabledByArg = getDriveFolderStructure('Kênh_Đầu_Tư', '2026-12-01', 'Idea', false);
  assert.equal(ideaDisabledByArg.enableMetadataPrefix, false);
  assert.equal(ideaDisabledByArg.contentTypeNumericPrefix, '');
  assert.equal(ideaDisabledByArg.contentTypeFolderName, 'Idea');
  assert.equal(ideaDisabledByArg.typeFolderName, 'Idea');
  assert.equal(ideaDisabledByArg.prefixedTypeFolderName, 'Idea');
  assert.equal(ideaDisabledByArg.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / Idea');

  setDriveMetadataPrefixEnabled(false, 'ch_content_stage');
  const draftDisabledBySetting = getDriveFolderStructure(
    'ch_content_stage',
    '2026-12-01',
    {
      channelName: 'Kênh Đầu Tư',
      contentType: 'Draft'
    }
  );
  assert.equal(draftDisabledBySetting.enableMetadataPrefix, false);
  assert.equal(draftDisabledBySetting.contentTypeFolderName, 'Draft');
  assert.equal(draftDisabledBySetting.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / Draft');

  const finalDisabledBySetting = getDriveFolderStructure(
    'ch_content_stage',
    '2026-12-01',
    '03_Final'
  );
  assert.equal(finalDisabledBySetting.enableMetadataPrefix, false);
  assert.equal(finalDisabledBySetting.contentTypeFolderName, 'Final');
  assert.equal(finalDisabledBySetting.structurePath, 'Kênh_Đầu_Tư / 2026-12-01 / Final');
  assert.equal(finalDisabledBySetting.byContentType.idea.folderName, 'Idea');
  assert.equal(finalDisabledBySetting.byContentType.draft.folderName, 'Draft');
  assert.equal(finalDisabledBySetting.byContentType.final.folderName, 'Final');

  resetDriveMetadataPrefixPreferenceForTest();
});

test('U30 — Thanh tiến trình tải tệp lên (Progress Bar) & Ước tính thời gian hoàn tất (ETA) trong Pipeline và Media Studio', async () => {
  const {
    formatUploadBytesVi,
    formatUploadSpeedVi,
    formatUploadEtaVi,
    computeDriveUploadProgressMetrics,
    buildChannelDriveUploadSummaryProgress,
    reportManualFileImportProgress,
    runSimulatedDriveUploadProgress,
    resetDriveUploadProgressForTest,
    clearLocalMediaStoreForTest
  } = await import('../services/driveUploadQueue');

  resetDriveUploadProgressForTest();
  clearLocalMediaStoreForTest();

  // 1. Kiểm tra định dạng dung lượng, tốc độ tải và thời gian hoàn tất dự kiến (ETA)
  assert.equal(formatUploadBytesVi(512), '512 B');
  assert.equal(formatUploadBytesVi(2048), '2.0 KB');
  assert.equal(formatUploadBytesVi(2 * 1024 * 1024), '2.00 MB');

  assert.equal(formatUploadSpeedVi(512 * 1024), '512 KB/s');
  assert.equal(formatUploadSpeedVi(2 * 1024 * 1024), '2.00 MB/s');

  assert.equal(formatUploadEtaVi(0, 'completed'), 'Đã hoàn tất 100%');
  assert.equal(formatUploadEtaVi(5, 'uploading'), 'Còn khoảng 5 giây');
  assert.equal(formatUploadEtaVi(75, 'uploading'), 'Còn khoảng 1 phút 15 giây');
  assert.equal(formatUploadEtaVi(3, 'failed'), 'Tạm dừng do lỗi tải lên');

  // 2. Kiểm tra computeDriveUploadProgressMetrics tính toán chính xác % và ETA
  const halfMetrics = computeDriveUploadProgressMetrics({
    totalFiles: 4,
    completedFiles: 2,
    totalBytes: 1000 * 1024,
    uploadedBytes: 500 * 1024,
    elapsedMs: 1000,
    currentFileFraction: 0,
    phase: 'uploading'
  });
  assert.equal(halfMetrics.overallPercent, 50);
  assert.ok(halfMetrics.etaSeconds >= 1);
  assert.ok(halfMetrics.formattedEtaVi.includes('Còn khoảng'));

  const doneMetrics = computeDriveUploadProgressMetrics({
    totalFiles: 4,
    completedFiles: 4,
    totalBytes: 1000 * 1024,
    uploadedBytes: 1000 * 1024,
    elapsedMs: 2000,
    phase: 'completed'
  });
  assert.equal(doneMetrics.overallPercent, 100);
  assert.equal(doneMetrics.etaSeconds, 0);
  assert.equal(doneMetrics.formattedEtaVi, 'Đã hoàn tất 100%');

  // 3. Kiểm tra reportManualFileImportProgress khi thực hiện hành động upload tệp từ máy tính
  const uploadingSnap = reportManualFileImportProgress({
    channelId: 'ch_prog_test',
    itemId: 'item_prog_1',
    slotKey: 'cover_image',
    fileName: 'bia_moi.png',
    kind: 'image',
    sizeBytes: 300 * 1024,
    phase: 'uploading',
    percent: 45
  });
  assert.equal(uploadingSnap.isActive, true);
  assert.equal(uploadingSnap.overallPercent, 45);
  assert.ok(uploadingSnap.formattedEtaVi.includes('Còn khoảng'));

  const summaryDuringUpload = buildChannelDriveUploadSummaryProgress({
    channelId: 'ch_prog_test',
    itemId: 'item_prog_1'
  });
  assert.equal(summaryDuringUpload.isActive, true);
  assert.equal(summaryDuringUpload.percent, 45);

  const completedImportSnap = reportManualFileImportProgress({
    channelId: 'ch_prog_test',
    itemId: 'item_prog_1',
    slotKey: 'cover_image',
    fileName: 'bia_moi.png',
    driveFileName: 'Ngay01_cover_image_bia_moi.png',
    targetFolderPath: '01_Hinh_Anh',
    kind: 'image',
    sizeBytes: 300 * 1024,
    phase: 'completed',
    percent: 100
  });
  assert.equal(completedImportSnap.isActive, false);
  assert.equal(completedImportSnap.overallPercent, 100);
  assert.equal(completedImportSnap.formattedEtaVi, 'Đã hoàn tất 100%');

  // 4. Kiểm tra runSimulatedDriveUploadProgress phát các bước tiến trình từ 0% -> 100%
  resetDriveUploadProgressForTest();
  const simResult = await runSimulatedDriveUploadProgress({
    channelId: 'ch_prog_test',
    channelName: 'Kênh Tiến Trình',
    stepDelayMs: 0
  });
  assert.equal(simResult.phase, 'completed');
  assert.equal(simResult.overallPercent, 100);
  assert.equal(simResult.completedFiles, 4);
  assert.equal(simResult.totalFiles, 4);
  assert.equal(simResult.formattedEtaVi, 'Đã hoàn tất 100%');

  resetDriveUploadProgressForTest();
  clearLocalMediaStoreForTest();
});

test('U31 — Tính toán & hiển thị tổng dung lượng sử dụng và hạn mức lưu trữ của từng thư mục Google Drive', async () => {
  const {
    DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES,
    DEFAULT_TYPE_FOLDER_STORAGE_QUOTA_BYTES,
    formatDriveStorageQuotaVi,
    computeDriveFolderStorageMetrics,
    buildChannelDriveStructureOverview,
    buildChannelItemDriveSyncSummary,
    buildSimulatedPreviewAssetsFromProgressSnapshot,
    runSimulatedDriveUploadProgress,
    resetDriveUploadProgressForTest,
    clearLocalMediaStoreForTest
  } = await import('../services/driveUploadQueue');
  const { resetDriveMetadataPrefixPreferenceForTest } = await import(
    '../services/googleDriveService'
  );

  resetDriveUploadProgressForTest();
  clearLocalMediaStoreForTest();
  resetDriveMetadataPrefixPreferenceForTest();

  // 1. Kiểm tra định dạng dung lượng & hạn mức lưu trữ chuẩn tiếng Việt
  assert.equal(formatDriveStorageQuotaVi(0), '0 B');
  assert.equal(formatDriveStorageQuotaVi(512), '512 B');
  assert.equal(formatDriveStorageQuotaVi(240 * 1024), '240.0 KB');
  assert.equal(formatDriveStorageQuotaVi(50 * 1024 * 1024), '50 MB');
  assert.equal(formatDriveStorageQuotaVi(500 * 1024 * 1024), '500 MB');
  assert.equal(formatDriveStorageQuotaVi(2.5 * 1024 * 1024), '2.50 MB');
  assert.equal(formatDriveStorageQuotaVi(2 * 1024 ** 4), '2 TB');

  // 2. Kiểm tra computeDriveFolderStorageMetrics với các ngưỡng hạn mức normal / warning / critical
  const normalMetrics = computeDriveFolderStorageMetrics({
    assets: [
      { sizeBytes: 10 * 1024 * 1024, driveSyncStatus: 'synced' },
      { sizeBytes: 5 * 1024 * 1024, driveSyncStatus: 'queued' }
    ],
    quotaBytes: 50 * 1024 * 1024,
    parentTotalBytes: 30 * 1024 * 1024
  });
  assert.equal(normalMetrics.totalSizeBytes, 15 * 1024 * 1024);
  assert.equal(normalMetrics.syncedSizeBytes, 10 * 1024 * 1024);
  assert.equal(normalMetrics.pendingSizeBytes, 5 * 1024 * 1024);
  assert.equal(normalMetrics.formattedTotalSizeVi, '15 MB');
  assert.equal(normalMetrics.formattedQuotaVi, '50 MB');
  assert.equal(normalMetrics.quotaUsagePercent, 30);
  assert.equal(normalMetrics.formattedQuotaUsagePercentVi, '30%');
  assert.equal(normalMetrics.shareOfParentPercent, 50);
  assert.equal(normalMetrics.quotaHealth, 'normal');

  const warningMetrics = computeDriveFolderStorageMetrics({
    assets: [{ sizeBytes: 40 * 1024 * 1024, driveSyncStatus: 'synced' }],
    quotaBytes: 50 * 1024 * 1024
  });
  assert.equal(warningMetrics.quotaUsagePercent, 80);
  assert.equal(warningMetrics.quotaHealth, 'warning');

  const criticalMetrics = computeDriveFolderStorageMetrics({
    assets: [{ sizeBytes: 48 * 1024 * 1024, driveSyncStatus: 'synced' }],
    quotaBytes: 50 * 1024 * 1024
  });
  assert.equal(criticalMetrics.quotaUsagePercent, 96);
  assert.equal(criticalMetrics.quotaHealth, 'critical');

  // 3. Kiểm tra buildChannelDriveStructureOverview & buildChannelItemDriveSyncSummary phân bổ đúng dung lượng từng thư mục
  const sampleAssets = [
    {
      id: 'ast_img_1',
      ownerId: 'local',
      channelId: 'ch_storage_test',
      itemId: 'item_s1',
      outputId: 'out_s1',
      agentId: 'image_gen' as const,
      sceneNumber: 0,
      slotKey: 'cover_image',
      kind: 'image' as const,
      source: 'manual_imported' as const,
      productionModeAtCreation: 'manual_all' as const,
      fileName: 'cover.png',
      mimeType: 'image/png',
      sizeBytes: 5 * 1024 * 1024, // 5 MB
      driveFileId: 'drv_1',
      driveFolderId: 'fld_img',
      driveWebViewLink: 'https://drive.google.com/file/d/drv_1/view',
      driveSyncStatus: 'synced' as const,
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z'
    },
    {
      id: 'ast_vid_1',
      ownerId: 'local',
      channelId: 'ch_storage_test',
      itemId: 'item_s1',
      outputId: 'out_s1',
      agentId: 'video_gen' as const,
      sceneNumber: 1,
      slotKey: 'scene_1_video',
      kind: 'video' as const,
      source: 'manual_imported' as const,
      productionModeAtCreation: 'manual_all' as const,
      fileName: 'scene1.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 35 * 1024 * 1024, // 35 MB
      driveFileId: null,
      driveFolderId: null,
      driveWebViewLink: null,
      driveSyncStatus: 'queued' as const,
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z'
    },
    {
      id: 'ast_aud_1',
      ownerId: 'local',
      channelId: 'ch_storage_test',
      itemId: 'item_s1',
      outputId: 'out_s1',
      agentId: 'video_gen' as const,
      sceneNumber: null,
      slotKey: 'master_voiceover',
      kind: 'audio' as const,
      source: 'manual_imported' as const,
      productionModeAtCreation: 'manual_all' as const,
      fileName: 'voice.wav',
      mimeType: 'audio/wav',
      sizeBytes: 10 * 1024 * 1024, // 10 MB
      driveFileId: 'drv_3',
      driveFolderId: 'fld_aud',
      driveWebViewLink: 'https://drive.google.com/file/d/drv_3/view',
      driveSyncStatus: 'synced' as const,
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z'
    }
  ];

  const overview = buildChannelDriveStructureOverview({
    channelId: 'ch_storage_test',
    channelName: 'Kênh Lưu Trữ',
    referenceDate: '2026-11-20',
    assets: sampleAssets
  });

  assert.equal(overview.totalSizeBytes, 50 * 1024 * 1024);
  assert.equal(overview.syncedSizeBytes, 15 * 1024 * 1024);
  assert.equal(overview.pendingSizeBytes, 35 * 1024 * 1024);
  assert.equal(overview.formattedTotalSizeVi, '50 MB');
  assert.equal(overview.storageQuotaBytes, DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES);
  assert.equal(overview.formattedStorageQuotaVi, '500 MB');
  assert.equal(overview.quotaUsagePercent, 10);
  assert.equal(overview.formattedQuotaUsagePercentVi, '10%');
  assert.equal(overview.cloudDriveProQuotaVi, '2 TB');

  const imgFolder = overview.typeFolders.find((f) => f.meta.key === '01_Hinh_Anh')!;
  const vidFolder = overview.typeFolders.find((f) => f.meta.key === '02_Video_Canh_Quay')!;
  const audFolder = overview.typeFolders.find((f) => f.meta.key === '03_Am_Thanh')!;
  const subFolder = overview.typeFolders.find((f) => f.meta.key === '04_Phu_De_Va_Ban_Dung')!;

  assert.equal(imgFolder.totalSizeBytes, 5 * 1024 * 1024);
  assert.equal(imgFolder.formattedTotalSizeVi, '5 MB');
  assert.equal(imgFolder.folderQuotaBytes, DEFAULT_TYPE_FOLDER_STORAGE_QUOTA_BYTES['01_Hinh_Anh']);
  assert.equal(imgFolder.formattedFolderQuotaVi, '50 MB');
  assert.equal(imgFolder.quotaUsagePercent, 10);
  assert.equal(imgFolder.shareOfChannelPercent, 10);

  assert.equal(vidFolder.totalSizeBytes, 35 * 1024 * 1024);
  assert.equal(vidFolder.formattedTotalSizeVi, '35 MB');
  assert.equal(vidFolder.formattedFolderQuotaVi, '350 MB');
  assert.equal(vidFolder.quotaUsagePercent, 10);
  assert.equal(vidFolder.shareOfChannelPercent, 70);

  assert.equal(audFolder.totalSizeBytes, 10 * 1024 * 1024);
  assert.equal(audFolder.formattedTotalSizeVi, '10 MB');
  assert.equal(audFolder.formattedFolderQuotaVi, '80 MB');
  assert.equal(audFolder.quotaUsagePercent, 12.5);
  assert.equal(audFolder.shareOfChannelPercent, 20);

  assert.equal(subFolder.totalSizeBytes, 0);
  assert.equal(subFolder.formattedTotalSizeVi, '0 B');
  assert.equal(subFolder.formattedFolderQuotaVi, '20 MB');
  assert.equal(subFolder.quotaUsagePercent, 0);

  const itemSummary = buildChannelItemDriveSyncSummary({
    assets: sampleAssets,
    channelId: 'ch_storage_test',
    channelName: 'Kênh Lưu Trữ',
    date: '2026-11-20',
    day: 1,
    topic: 'Quản lý dung lượng Drive'
  });
  assert.equal(itemSummary.formattedTotalSizeVi, '50 MB');
  assert.equal(itemSummary.formattedStorageQuotaVi, '500 MB');
  assert.equal(itemSummary.folders[0].formattedTotalSizeVi, '5 MB');
  assert.equal(itemSummary.folders[1].formattedTotalSizeVi, '35 MB');

  // 4. Kiểm tra buildSimulatedPreviewAssetsFromProgressSnapshot đồng bộ dung lượng 4 thư mục khi chạy mô phỏng
  const simSnap = await runSimulatedDriveUploadProgress({
    channelId: 'ch_sim_storage',
    channelName: 'Kênh Mô Phỏng Dung Lượng',
    stepDelayMs: 0
  });
  const simPreviewAssets = buildSimulatedPreviewAssetsFromProgressSnapshot(
    'ch_sim_storage',
    simSnap
  );
  assert.equal(simPreviewAssets.length, 4);
  const simOverview = buildChannelDriveStructureOverview({
    channelId: 'ch_sim_storage',
    channelName: 'Kênh Mô Phỏng Dung Lượng',
    assets: simPreviewAssets
  });
  assert.ok(simOverview.totalSizeBytes > 1024 * 1024);
  assert.equal(simOverview.typeFolders.every((tf) => tf.totalSizeBytes > 0), true);

  resetDriveUploadProgressForTest();
  clearLocalMediaStoreForTest();
});

test('U32 — Tự động phát hiện thư mục cache cũ/đã xóa (trashed/404), tạo lại cây 4 tầng & đồng bộ hàng loạt nhiều tệp không bị treo ở tệp thứ 2', async () => {
  const memLocal = new Map<string, string>();
  const memSession = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      },
      clear: () => {
        memLocal.clear();
      }
    },
    sessionStorage: {
      getItem: (k: string) => memSession.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memSession.set(k, v);
      },
      removeItem: (k: string) => {
        memSession.delete(k);
      },
      clear: () => {
        memSession.clear();
      }
    }
  };

  const {
    GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY,
    clearDriveFolderCacheForTest,
    getCachedDriveFolderId,
    setDriveAccessToken,
    revokeCachedDriveToken,
    resetDriveMetadataPrefixPreferenceForTest
  } = await import('../services/googleDriveService');
  const {
    enqueueDriveMediaUpload,
    flushSingleDriveUpload,
    syncChannelItemAssetsToDrive,
    getDriveUploadProgressSnapshot,
    subscribeDriveUploadProgress,
    resetDriveUploadProgressForTest,
    clearLocalMediaStoreForTest
  } = await import('../services/driveUploadQueue');

  const prevFetch = globalThis.fetch;
  clearDriveFolderCacheForTest();
  resetDriveUploadProgressForTest();
  clearLocalMediaStoreForTest();
  resetDriveMetadataPrefixPreferenceForTest();

  // Mô phỏng reload trang: RAM trống hoàn toàn nhưng localStorage vẫn còn ID thư mục cũ đã bị xóa (trashed)
  memLocal.set(
    GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY,
    JSON.stringify({
      'root::Channel Studio Assets': 'stale_trashed_root',
      'stale_trashed_root::Kênh_Test_Sync': 'stale_trashed_channel',
      'stale_trashed_channel::2026-12-10': 'stale_trashed_date',
      'stale_trashed_date::01_Idea_01_Hinh_Anh': 'stale_trashed_img'
    })
  );

  setDriveAccessToken('ya29.test_batch_sync_token', 3600);

  const createdFolders: Array<{
    id: string;
    name: string;
    parents?: string[];
    appProperties?: Record<string, string>;
  }> = [];
  const uploadedFiles: Array<{ name: string; parents?: string[]; uploadId: string }> = [];
  const verifiedChecks: string[] = [];
  let folderSeq = 1;
  let uploadSeq = 1;
  let failSecondUpload = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    // 1. Verify cached folder check (?fields=id,trashed,parents)
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files/') && url.includes('fields=id,trashed,parents')) {
      const folderId = decodeURIComponent(
        url.split('/drive/v3/files/')[1].split('?')[0]
      );
      verifiedChecks.push(folderId);
      if (folderId.startsWith('stale_')) {
        return new Response(
          JSON.stringify({ id: folderId, trashed: true, parents: [] }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ id: folderId, trashed: false }),
        { status: 200 }
      );
    }

    // 2. Folder search query
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files?')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }

    // 3. Create folder
    if (method === 'POST' && url.includes('googleapis.com/drive/v3/files')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        name: string;
        parents?: string[];
        appProperties?: Record<string, string>;
      };
      const id = `fresh_fld_${folderSeq++}`;
      createdFolders.push({
        id,
        name: body.name,
        parents: body.parents,
        appProperties: body.appProperties
      });
      return new Response(
        JSON.stringify({
          id,
          name: body.name,
          webViewLink: `https://drive.google.com/drive/folders/${id}`
        }),
        { status: 200 }
      );
    }

    // 4. Upload (hỗ trợ cả multipart <= 4MB và resumable > 4MB)
    if (method === 'POST' && url.includes('googleapis.com/upload/drive/v3/files')) {
      const uploadId = `up_${uploadSeq++}`;
      if (url.includes('uploadType=multipart')) {
        const bodyText =
          init?.body && typeof (init.body as Blob).text === 'function'
            ? await (init.body as Blob).text()
            : String(init?.body || '');
        const jsonMatch = bodyText.match(/\{[\s\S]*?"name"[\s\S]*?\}/);
        const parsedMeta = jsonMatch
          ? (JSON.parse(jsonMatch[0]) as { name: string; parents?: string[]; mimeType?: string })
          : { name: 'uploaded_file', parents: [] as string[], mimeType: 'application/octet-stream' };

        if (failSecondUpload && parsedMeta.name.includes('scene_1_video')) {
          return new Response(
            JSON.stringify({ error: { message: 'Simulated upload error on file 2' } }),
            { status: 500 }
          );
        }
        uploadedFiles.push({
          name: parsedMeta.name,
          parents: parsedMeta.parents,
          uploadId
        });
        return new Response(
          JSON.stringify({
            id: `drv_file_${uploadId}`,
            name: parsedMeta.name,
            size: '2048',
            mimeType: parsedMeta.mimeType
          }),
          { status: 200 }
        );
      }

      const body = JSON.parse(String(init?.body || '{}')) as {
        name: string;
        parents?: string[];
      };
      if (failSecondUpload && body.name.includes('scene_1_video')) {
        return new Response(JSON.stringify({ error: { message: 'Simulated upload error on file 2' } }), {
          status: 500
        });
      }
      uploadedFiles.push({ name: body.name, parents: body.parents, uploadId });
      return new Response('', {
        status: 200,
        headers: {
          Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}`
        }
      });
    }

    // 5. Resumable upload PUT bytes
    if (method === 'PUT' && url.includes('upload_id=')) {
      const uploadId = url.split('upload_id=')[1];
      return new Response(
        JSON.stringify({
          id: `drv_file_${uploadId}`,
          name: uploadedFiles.find((u) => u.uploadId === uploadId)?.name || 'uploaded',
          size: '2048'
        }),
        { status: 200 }
      );
    }

    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const progressEvents: Array<{ phase: string; isActive: boolean; percent: number }> = [];
  const unsub = subscribeDriveUploadProgress((snap) => {
    progressEvents.push({
      phase: snap.phase,
      isActive: snap.isActive,
      percent: snap.overallPercent
    });
  });

  try {
    const baseAsset = {
      ownerId: 'local',
      channelId: 'ch_sync_multi',
      itemId: 'item_sync_multi',
      outputId: 'local_video_gen_item_sync_multi',
      agentId: 'video_gen' as const,
      productionModeAtCreation: 'manual_all' as const,
      driveFileId: null,
      driveFolderId: null,
      driveChannelFolderId: null,
      driveDayFolderId: null,
      driveFolderWebViewLink: null,
      driveWebViewLink: null,
      driveSyncStatus: 'local_only' as const,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z'
    };

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_multi_1',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        fileName: 'cover.png',
        mimeType: 'image/png',
        sizeBytes: 4096
      },
      blob: new Blob(['img-bytes'], { type: 'image/png' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 2,
      topic: 'Kiểm tra đồng bộ nhiều tệp',
      contentStatus: 'idea',
      syncImmediately: false
    });

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_multi_2',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        fileName: 'scene1.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 8192
      },
      blob: new Blob(['vid-bytes'], { type: 'video/mp4' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 2,
      topic: 'Kiểm tra đồng bộ nhiều tệp',
      contentStatus: 'idea',
      syncImmediately: false
    });

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_multi_3',
        sceneNumber: null,
        slotKey: 'master_voiceover',
        kind: 'audio',
        source: 'manual_imported',
        fileName: 'voice.wav',
        mimeType: 'audio/wav',
        sizeBytes: 4096
      },
      blob: new Blob(['wav-bytes'], { type: 'audio/wav' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 2,
      topic: 'Kiểm tra đồng bộ nhiều tệp',
      contentStatus: 'idea',
      syncImmediately: false
    });

    // 1. Chạy đồng bộ hàng loạt 3 tệp khi localStorage đang chứa folder ID bị trashed
    const batchRes = await syncChannelItemAssetsToDrive({
      channelId: 'ch_sync_multi',
      itemId: 'item_sync_multi',
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 2,
      topic: 'Kiểm tra đồng bộ nhiều tệp',
      contentStatus: 'idea'
    });

    assert.equal(batchRes.syncedCount, 3, 'Phải tải lên thành công cả 3 tệp thay vì dừng sau tệp 1');
    assert.equal(batchRes.failedCount, 0);
    assert.ok(verifiedChecks.includes('stale_trashed_root'), 'Phải kiểm tra tính hợp lệ của thư mục cache cũ trước khi dùng');
    assert.equal(
      createdFolders.some((f) => f.name === 'Channel Studio Assets'),
      true,
      'Phải tự động tạo lại thư mục gốc khi cache cũ bị trashed'
    );
    assert.equal(
      createdFolders.some((f) => f.name === 'Kênh_Test_Sync'),
      true
    );
    assert.equal(
      createdFolders.some((f) => f.name === '2026-12-10'),
      true
    );
    assert.equal(
      createdFolders.some(
        (f) => f.name === '01_Hinh_Anh' && f.appProperties?.statusPrefix === '01_Idea'
      ),
      true
    );
    assert.equal(
      createdFolders.some(
        (f) => f.name === '02_Video_Canh_Quay' && f.appProperties?.statusPrefix === '01_Idea'
      ),
      true
    );
    assert.equal(
      createdFolders.some(
        (f) => f.name === '03_Am_Thanh' && f.appProperties?.statusPrefix === '01_Idea'
      ),
      true
    );
    // Không tệp nào được upload vào thư mục trashed cũ
    assert.equal(
      uploadedFiles.every((u) => !String(u.parents?.[0] || '').startsWith('stale_')),
      true
    );
    // Snapshot cuối cùng phải đóng cleanly (isActive = false, 100%)
    const finalSnap = getDriveUploadProgressSnapshot();
    assert.equal(finalSnap.isActive, false);
    assert.equal(finalSnap.overallPercent, 100);
    assert.equal(finalSnap.completedFiles, 3);

    // 2. Kiểm tra tải từng tệp (flushSingleDriveUpload) vào một ngày mới -> tự tạo đầy đủ cấu trúc thư mục 4 tầng mới trên Drive
    const singleSynced = await flushSingleDriveUpload('ast_multi_1', {
      channelName: 'Kênh Test Sync',
      date: '2026-12-11',
      day: 2,
      topic: 'Kiểm tra đồng bộ nhiều tệp',
      contentStatus: 'published'
    });
    assert.equal(singleSynced.driveSyncStatus, 'synced');
    assert.equal(
      createdFolders.some((f) => f.name === '2026-12-11' && f.appProperties?.statusPrefix === '03_Final'),
      true,
      'Tải từng tệp vẫn phải tự động tạo thư mục ngày mới tương ứng trên Google Drive'
    );
    assert.equal(
      createdFolders.some(
        (f) =>
          f.name === '01_Hinh_Anh' &&
          f.appProperties?.dateFolder === '2026-12-11' &&
          f.appProperties?.statusPrefix === '03_Final'
      ),
      true,
      'Tải từng tệp vẫn phải tự động tạo thư mục loại tệp đích tương ứng trên Google Drive'
    );
    assert.ok(getCachedDriveFolderId('Channel Studio Assets', null)?.startsWith('fresh_fld_'));

    // 3. Kiểm tra khi tệp ở giữa (tệp 2) lỗi: tệp 1 và tệp 3 vẫn hoàn thành và thanh progress không bị treo loading mãi
    failSecondUpload = true;
    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_partial_1',
        itemId: 'item_partial',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        fileName: 'p1.png',
        mimeType: 'image/png',
        sizeBytes: 2048
      },
      blob: new Blob(['p1'], { type: 'image/png' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 3,
      topic: 'Kiểm tra lỗi giữa chừng',
      contentStatus: 'draft',
      syncImmediately: false
    });
    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_partial_2',
        itemId: 'item_partial',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        fileName: 'p2.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 4096
      },
      blob: new Blob(['p2'], { type: 'video/mp4' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 3,
      topic: 'Kiểm tra lỗi giữa chừng',
      contentStatus: 'draft',
      syncImmediately: false
    });
    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'ast_partial_3',
        itemId: 'item_partial',
        sceneNumber: null,
        slotKey: 'master_voiceover',
        kind: 'audio',
        source: 'manual_imported',
        fileName: 'p3.wav',
        mimeType: 'audio/wav',
        sizeBytes: 2048
      },
      blob: new Blob(['p3'], { type: 'audio/wav' }),
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 3,
      topic: 'Kiểm tra lỗi giữa chừng',
      contentStatus: 'draft',
      syncImmediately: false
    });

    const partialRes = await syncChannelItemAssetsToDrive({
      channelId: 'ch_sync_multi',
      itemId: 'item_partial',
      channelName: 'Kênh Test Sync',
      date: '2026-12-10',
      day: 3,
      topic: 'Kiểm tra lỗi giữa chừng',
      contentStatus: 'draft'
    });
    assert.equal(partialRes.syncedCount, 2, 'Tệp 1 và Tệp 3 vẫn tải lên thành công dù Tệp 2 lỗi');
    assert.equal(partialRes.failedCount, 1);
    const snapAfterPartial = getDriveUploadProgressSnapshot();
    assert.equal(snapAfterPartial.isActive, false, 'Thanh progress phải tắt trạng thái loading sau khi xong đợt đồng bộ có lỗi');
    assert.ok(progressEvents.length >= 4);
  } finally {
    unsub();
    globalThis.fetch = prevFetch;
    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
    resetDriveUploadProgressForTest();
    clearLocalMediaStoreForTest();
    resetDriveMetadataPrefixPreferenceForTest();
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U33 — Tối ưu giao diện Drawer ít cuộn: classifyOutputFieldGridSpan & resolveMediaStudioSubTabVisibility', async () => {
  const {
    classifyOutputFieldGridSpan,
    resolveMediaStudioSubTabVisibility
  } = await import('./contextBuilder');

  // 1. Trường ngắn (<=180 ký tự, số, boolean, danh sách tag <= 4 phần tử) dùng 1 cột gọn gàng
  assert.equal(classifyOutputFieldGridSpan('hook', 'Mở đầu 3 giây cực cuốn'), 'col-span-1');
  assert.equal(classifyOutputFieldGridSpan('duration_sec', 45), 'col-span-1');
  assert.equal(classifyOutputFieldGridSpan('pass', true), 'col-span-1');
  assert.equal(classifyOutputFieldGridSpan('hashtags', ['#ai', '#shorts', '#meohay']), 'col-span-1');

  // 2. Trường dài / bảng biểu / kịch bản / phân cảnh dùng toàn bộ 2 cột
  assert.equal(classifyOutputFieldGridSpan('script', { hook: 'A', main: 'B' }), 'md:col-span-2');
  assert.equal(classifyOutputFieldGridSpan('shot_list', [{ scene: 1 }]), 'md:col-span-2');
  assert.equal(classifyOutputFieldGridSpan('scene_images', [{ scene: 1 }]), 'md:col-span-2');
  assert.equal(classifyOutputFieldGridSpan('caption', 'A'.repeat(220)), 'md:col-span-2');

  // 3. Phân vùng sub-tab Media Studio ẩn/hiện đúng khu vực để loại bỏ cuộn dài
  const slotsTabImg = resolveMediaStudioSubTabVisibility({
    subTab: 'slots_prompts',
    activeAgentId: 'image_gen'
  });
  assert.equal(slotsTabImg.showPromptPackSection, true);
  assert.equal(slotsTabImg.showUnifiedPreviewSection, true);
  assert.equal(slotsTabImg.showCanvasOrTimelineSection, false);
  assert.equal(slotsTabImg.showDriveHierarchySection, false);

  const canvasTab = resolveMediaStudioSubTabVisibility({
    subTab: 'studio_canvas_timeline',
    activeAgentId: 'video_gen'
  });
  assert.equal(canvasTab.showCanvasOrTimelineSection, true);
  assert.equal(canvasTab.showPromptPackSection, false);
  assert.equal(canvasTab.showModeAndToolsSection, false);

  const driveTab = resolveMediaStudioSubTabVisibility({
    subTab: 'drive_storage',
    activeAgentId: 'video_gen'
  });
  assert.equal(driveTab.showDriveHierarchySection, true);
  assert.equal(driveTab.showModeAndToolsSection, true);
  assert.equal(driveTab.showUnifiedPreviewSection, false);
  assert.equal(driveTab.showCanvasOrTimelineSection, false);

  const compactAll = resolveMediaStudioSubTabVisibility({
    subTab: 'compact_all',
    activeAgentId: 'post_publisher'
  });
  assert.equal(compactAll.showDriveHierarchySection, true);
  assert.equal(compactAll.showPromptPackSection, false);
  assert.equal(compactAll.defaultCollapsePromptSlotsLimit, 4);
});

test('U34 — Phát hiện khi xóa hết tệp/thư mục trên Google Drive: app tự chuyển trạng thái về Chờ đồng bộ & tái tạo cấu trúc khi đồng bộ lại', async () => {
  const {
    clearDriveFolderCacheForTest,
    getCachedDriveFolderId,
    registerChannelDriveName,
    revokeCachedDriveToken,
    setDriveAccessToken
  } = await import('../services/googleDriveService');
  const {
    buildChannelDriveStructureOverview,
    buildChannelDriveUploadSummaryProgress,
    clearLocalMediaStoreForTest,
    enqueueDriveMediaUpload,
    getItemMediaAssets,
    reconcileChannelDriveAssets,
    resetDriveUploadProgressForTest,
    syncChannelItemAssetsToDrive
  } = await import('../services/driveUploadQueue');

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  const memoryStorage = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => memoryStorage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStorage.set(k, v);
    },
    removeItem: (k: string) => {
      memoryStorage.delete(k);
    },
    clear: () => memoryStorage.clear(),
    key: (i: number) => Array.from(memoryStorage.keys())[i] ?? null,
    get length() {
      return memoryStorage.size;
    }
  };

  (globalThis as Record<string, unknown>).window = {
    localStorage: mockLocalStorage,
    sessionStorage: mockLocalStorage
  };

  clearLocalMediaStoreForTest();
  clearDriveFolderCacheForTest();
  resetDriveUploadProgressForTest();
  setDriveAccessToken('ya29.test_remote_delete_token', 3600);
  registerChannelDriveName('ch_recon', 'Kênh Đối Soát Drive');

  const remoteNodes = new Map<
    string,
    { id: string; name: string; parents: string[]; trashed: boolean; isFolder: boolean }
  >();
  let idSeq = 1;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    // 1. Query search folders
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files?')) {
      const qMatch = /[?&]q=([^&]+)/.exec(url);
      const decodedQ = qMatch ? decodeURIComponent(qMatch[1]) : '';
      const nameMatch = /name\s*=\s*'([^']+)'/.exec(decodedQ);
      const targetName = nameMatch ? nameMatch[1] : '';
      const parentMatch = /'([^']+)'\s+in\s+parents/.exec(decodedQ);
      const parentTarget = parentMatch ? parentMatch[1] : 'root';

      const found = Array.from(remoteNodes.values()).filter(
        (n) =>
          n.isFolder &&
          !n.trashed &&
          n.name === targetName &&
          (parentTarget === 'root' ? n.parents.length === 0 : n.parents.includes(parentTarget))
      );
      return new Response(
        JSON.stringify({ files: found.map((f) => ({ id: f.id, name: f.name })) }),
        { status: 200 }
      );
    }

    // 2. Single file / folder metadata GET (?fields=id,trashed...)
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files/')) {
      const targetId = decodeURIComponent(url.split('/drive/v3/files/')[1].split('?')[0]);
      const node = remoteNodes.get(targetId);
      if (!node) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'File not found' } }), {
          status: 404
        });
      }
      return new Response(
        JSON.stringify({
          id: node.id,
          name: node.name,
          trashed: node.trashed,
          explicitlyTrashed: node.trashed,
          parents: node.parents
        }),
        { status: 200 }
      );
    }

    // 3. Create folder
    if (method === 'POST' && url.includes('googleapis.com/drive/v3/files')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        name: string;
        parents?: string[];
      };
      const id = `drv_fld_${idSeq++}`;
      remoteNodes.set(id, {
        id,
        name: body.name,
        parents: body.parents || [],
        trashed: false,
        isFolder: true
      });
      return new Response(JSON.stringify({ id, name: body.name }), { status: 200 });
    }

    // 4. Upload multipart
    if (method === 'POST' && url.includes('googleapis.com/upload/drive/v3/files')) {
      const bodyText =
        init?.body && typeof (init.body as Blob).text === 'function'
          ? await (init.body as Blob).text()
          : String(init?.body || '');
      const jsonMatch = bodyText.match(/\{[\s\S]*?"name"[\s\S]*?\}/);
      const parsedMeta = jsonMatch
        ? (JSON.parse(jsonMatch[0]) as { name: string; parents?: string[]; mimeType?: string })
        : { name: 'file.bin', parents: [] as string[], mimeType: 'application/octet-stream' };
      const id = `drv_file_${idSeq++}`;
      remoteNodes.set(id, {
        id,
        name: parsedMeta.name,
        parents: parsedMeta.parents || [],
        trashed: false,
        isFolder: false
      });
      return new Response(
        JSON.stringify({
          id,
          name: parsedMeta.name,
          size: '4096',
          mimeType: parsedMeta.mimeType
        }),
        { status: 200 }
      );
    }

    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const baseAsset = {
      ownerId: 'local',
      channelId: 'ch_recon',
      itemId: 'item_recon_1',
      outputId: 'local_video_gen_item_recon_1',
      agentId: 'video_gen' as const,
      productionModeAtCreation: 'manual_all' as const,
      driveFileId: null,
      driveFolderId: null,
      driveChannelFolderId: null,
      driveDayFolderId: null,
      driveFolderWebViewLink: null,
      driveWebViewLink: null,
      driveSyncStatus: 'local_only' as const,
      createdAt: '2026-12-12T08:00:00.000Z',
      updatedAt: '2026-12-12T08:00:00.000Z'
    };

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'recon_ast_1',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        fileName: 'cover.png',
        mimeType: 'image/png',
        sizeBytes: 4096
      },
      blob: new Blob(['cover-bytes'], { type: 'image/png' }),
      channelName: 'Kênh Đối Soát Drive',
      date: '2026-12-12',
      day: 1,
      topic: 'Kiểm tra xóa trên Drive',
      contentStatus: 'idea'
    });

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'recon_ast_2',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        fileName: 'clip1.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 8192
      },
      blob: new Blob(['clip-bytes'], { type: 'video/mp4' }),
      channelName: 'Kênh Đối Soát Drive',
      date: '2026-12-12',
      day: 1,
      topic: 'Kiểm tra xóa trên Drive',
      contentStatus: 'idea'
    });

    // Bước 1: Đồng bộ thành công cả 2 tệp lần đầu
    const firstSync = await syncChannelItemAssetsToDrive({
      channelId: 'ch_recon',
      itemId: 'item_recon_1',
      channelName: 'Kênh Đối Soát Drive',
      date: '2026-12-12',
      day: 1,
      topic: 'Kiểm tra xóa trên Drive',
      contentStatus: 'idea'
    });
    assert.equal(firstSync.syncedCount, 2);
    assert.ok(getCachedDriveFolderId('Channel Studio Assets', null));

    const assetsAfterSync = getItemMediaAssets('ch_recon', 'item_recon_1');
    assert.equal(assetsAfterSync.every((a) => a.driveSyncStatus === 'synced'), true);
    const oldFileId1 = assetsAfterSync.find((a) => a.id === 'recon_ast_1')?.driveFileId;
    const oldFileId2 = assetsAfterSync.find((a) => a.id === 'recon_ast_2')?.driveFileId;
    assert.ok(oldFileId1 && oldFileId2);

    // Bước 2: Người dùng vào Google Drive xóa sạch (trash folder gốc + xóa file)
    for (const node of remoteNodes.values()) {
      node.trashed = true;
    }
    remoteNodes.delete(oldFileId1!);

    // Bước 3: Đối soát trạng thái với Google Drive
    const reconRes = await reconcileChannelDriveAssets({
      channelId: 'ch_recon',
      force: true
    });
    assert.equal(reconRes.checkedCount, 2);
    assert.equal(reconRes.deletedCount, 2, 'Phải phát hiện cả 2 tệp đã bị xóa/trashed trên Google Drive');
    assert.equal(reconRes.stillSyncedCount, 0);
    assert.equal(
      getCachedDriveFolderId('Channel Studio Assets', null),
      null,
      'Cache thư mục gốc đã bị xóa trên Drive phải bị hủy sạch'
    );

    const assetsAfterDelete = getItemMediaAssets('ch_recon', 'item_recon_1');
    assert.equal(
      assetsAfterDelete.every(
        (a) =>
          a.driveSyncStatus === 'local_only' &&
          a.driveFileId === null &&
          a.driveFolderId === null
      ),
      true,
      'Trạng thái trong app phải tự chuyển về Chờ đồng bộ (local_only) và xóa driveFileId cũ'
    );

    const overviewAfterDelete = buildChannelDriveStructureOverview({
      channelId: 'ch_recon',
      channelName: 'Kênh Đối Soát Drive',
      referenceDate: '2026-12-12',
      assets: assetsAfterDelete
    });
    assert.equal(overviewAfterDelete.allSynced, false);
    assert.equal(overviewAfterDelete.syncedCount, 0);
    assert.equal(overviewAfterDelete.pendingCount, 2);

    const progressAfterDelete = buildChannelDriveUploadSummaryProgress({
      channelId: 'ch_recon',
      itemId: 'item_recon_1',
      assets: assetsAfterDelete
    });
    assert.equal(progressAfterDelete.completedFiles, 0);
    assert.equal(progressAfterDelete.pendingFiles, 2);
    assert.notEqual(progressAfterDelete.percent, 100);

    // Bước 4: Đồng bộ lại sau khi bị xóa -> phải tự tạo lại cấu trúc thư mục mới và tải lên cả 2 tệp mới
    const resyncRes = await syncChannelItemAssetsToDrive({
      channelId: 'ch_recon',
      itemId: 'item_recon_1',
      channelName: 'Kênh Đối Soát Drive',
      date: '2026-12-12',
      day: 1,
      topic: 'Kiểm tra xóa trên Drive',
      contentStatus: 'idea'
    });
    assert.equal(resyncRes.syncedCount, 2);
    assert.equal(resyncRes.failedCount, 0);

    const assetsAfterResync = getItemMediaAssets('ch_recon', 'item_recon_1');
    const newFileId1 = assetsAfterResync.find((a) => a.id === 'recon_ast_1')?.driveFileId;
    const newFileId2 = assetsAfterResync.find((a) => a.id === 'recon_ast_2')?.driveFileId;
    assert.ok(newFileId1 && newFileId1 !== oldFileId1);
    assert.ok(newFileId2 && newFileId2 !== oldFileId2);

    // Bước 5: Xóa sạch trên Drive lần nữa và bấm thẳng syncChannelItemAssetsToDrive mà không gọi reconcile trước
    // -> syncChannelItemAssetsToDrive phải tự phát hiện đã bị xóa và đồng bộ lại 2 tệp mới!
    remoteNodes.clear();
    const directResync = await syncChannelItemAssetsToDrive({
      channelId: 'ch_recon',
      itemId: 'item_recon_1',
      channelName: 'Kênh Đối Soát Drive',
      date: '2026-12-12',
      day: 1,
      topic: 'Kiểm tra xóa trên Drive',
      contentStatus: 'idea'
    });
    assert.equal(directResync.alreadySyncedCount, 0);
    assert.equal(directResync.syncedCount, 2);
    assert.equal(directResync.failedCount, 0);

    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
    clearLocalMediaStoreForTest();
    resetDriveUploadProgressForTest();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U35 — Xóa tệp ở Preview Tài sản Media đã nhập đồng bộ tức thì sang các tab/module khác, thanh tiến trình, dung lượng thư mục, Drive Trash & không bị khôi phục lại từ cache', async () => {
  const memLocal = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      },
      clear: () => {
        memLocal.clear();
      }
    }
  };

  const {
    setDriveAccessToken,
    revokeCachedDriveToken,
    clearDriveFolderCacheForTest,
    resetDriveMetadataPrefixPreferenceForTest
  } = await import('../services/googleDriveService');
  const {
    enqueueDriveMediaUpload,
    syncChannelItemAssetsToDrive,
    removeItemMediaAsset,
    mergeLoadedItemMediaAssets,
    subscribeItemMediaAssets,
    subscribeChannelMediaAssets,
    buildChannelDriveStructureOverview,
    buildChannelDriveUploadSummaryProgress,
    getItemMediaAssets,
    getItemPreviewUrlsMap,
    resetDriveUploadProgressForTest,
    clearLocalMediaStoreForTest
  } = await import('../services/driveUploadQueue');

  const prevFetch = globalThis.fetch;
  clearDriveFolderCacheForTest();
  clearLocalMediaStoreForTest();
  resetDriveUploadProgressForTest();
  resetDriveMetadataPrefixPreferenceForTest();

  setDriveAccessToken('ya29.test_delete_sync_token', 3600);

  let idSeq = 1;
  const trashedDriveIds: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'PATCH' && url.includes('googleapis.com/drive/v3/files/')) {
      const fid = decodeURIComponent(url.split('/drive/v3/files/')[1].split('?')[0]);
      trashedDriveIds.push(fid);
      return new Response(JSON.stringify({ id: fid, trashed: true }), { status: 200 });
    }
    if (method === 'GET' && url.includes('googleapis.com/drive/v3/files?')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }
    if (method === 'POST' && url.includes('googleapis.com/drive/v3/files')) {
      const body = JSON.parse(String(init?.body || '{}')) as { name: string };
      return new Response(JSON.stringify({ id: `fld_${idSeq++}`, name: body.name }), { status: 200 });
    }
    if (method === 'POST' && url.includes('googleapis.com/upload/drive/v3/files')) {
      return new Response(
        JSON.stringify({ id: `drv_${idSeq++}`, name: 'uploaded.bin', size: '4096' }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const channelId = 'ch_del_sync';
    const itemId = 'item_del_sync_1';
    const baseAsset = {
      ownerId: 'local',
      channelId,
      itemId,
      outputId: 'local_video_gen_item_del_sync_1',
      agentId: 'video_gen' as const,
      productionModeAtCreation: 'manual_all' as const,
      driveFileId: null,
      driveFolderId: null,
      driveChannelFolderId: null,
      driveDayFolderId: null,
      driveFolderWebViewLink: null,
      driveWebViewLink: null,
      driveSyncStatus: 'local_only' as const,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-15T08:00:00.000Z'
    };

    const imgAsset = await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'del_ast_img',
        sceneNumber: 0,
        slotKey: 'cover_image',
        kind: 'image',
        source: 'manual_imported',
        fileName: 'cover_delete.png',
        mimeType: 'image/png',
        sizeBytes: 2048
      },
      blob: new Blob(['img-data'], { type: 'image/png' }),
      channelName: 'Kênh Đồng Bộ Xóa',
      date: '2026-12-15',
      day: 1,
      topic: 'Xóa đồng bộ đa nơi'
    });

    await enqueueDriveMediaUpload({
      asset: {
        ...baseAsset,
        id: 'del_ast_vid',
        sceneNumber: 1,
        slotKey: 'scene_1_video',
        kind: 'video',
        source: 'manual_imported',
        fileName: 'scene1_keep.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 8192
      },
      blob: new Blob(['vid-data'], { type: 'video/mp4' }),
      channelName: 'Kênh Đồng Bộ Xóa',
      date: '2026-12-15',
      day: 1,
      topic: 'Xóa đồng bộ đa nơi'
    });

    await syncChannelItemAssetsToDrive({
      channelId,
      itemId,
      channelName: 'Kênh Đồng Bộ Xóa',
      date: '2026-12-15',
      day: 1,
      topic: 'Xóa đồng bộ đa nơi'
    });

    let latestItemAssets: typeof imgAsset[] = [];
    let latestItemPreviews: Record<string, string> = {};
    let latestChannelAssets: typeof imgAsset[] = [];

    const unsubItem = subscribeItemMediaAssets(channelId, itemId, (list, previews) => {
      latestItemAssets = list;
      latestItemPreviews = previews;
    });
    const unsubChan = subscribeChannelMediaAssets(channelId, (list) => {
      latestChannelAssets = list;
    });

    assert.equal(latestItemAssets.length, 2);
    assert.equal(latestChannelAssets.length, 2);
    assert.ok(latestItemPreviews.cover_image);

    const syncedImg = latestItemAssets.find((a) => a.slotKey === 'cover_image')!;
    const syncedImgDriveId = syncedImg.driveFileId!;

    // 1. Xóa tệp cover_image ở Preview -> kiểm tra đồng bộ tức thì ở các nơi khác
    await removeItemMediaAsset(channelId, itemId, 'cover_image');

    assert.equal(latestItemAssets.length, 1);
    assert.equal(latestItemAssets[0].slotKey, 'scene_1_video');
    assert.equal(latestItemPreviews.cover_image, undefined, 'Preview URL của tệp đã xóa phải bị gỡ');
    assert.equal(latestItemPreviews.del_ast_img, undefined);
    assert.equal(getItemPreviewUrlsMap(channelId, itemId).cover_image, undefined);
    assert.equal(latestChannelAssets.length, 1, 'Banner kênh (Pipeline/Calendar) phải cập nhật còn 1 tệp');
    assert.ok(
      trashedDriveIds.includes(syncedImgDriveId),
      'Tệp đã đồng bộ trước đó trên Google Drive phải được chuyển vào thùng rác khi xóa'
    );

    const progressAfterFirstDelete = buildChannelDriveUploadSummaryProgress({
      channelId,
      itemId
    });
    assert.equal(progressAfterFirstDelete.totalFiles, 1, 'Thanh tiến trình phải cập nhật còn 1 tệp');
    assert.equal(progressAfterFirstDelete.completedFiles, 1);

    const overviewAfterFirstDelete = buildChannelDriveStructureOverview({
      channelId,
      channelName: 'Kênh Đồng Bộ Xóa',
      referenceDate: '2026-12-15',
      assets: latestChannelAssets
    });
    const imgFolder = overviewAfterFirstDelete.typeFolders.find((f) => f.meta.key === '01_Hinh_Anh')!;
    assert.equal(imgFolder.totalCount, 0);
    assert.equal(imgFolder.totalSizeBytes, 0);

    // 2. Giả lập chuyển bước 6a -> 6b -> 7b gọi mergeLoadedItemMediaAssets với dữ liệu cũ -> không được làm sống lại tệp vừa xóa
    mergeLoadedItemMediaAssets(channelId, itemId, [syncedImg]);
    assert.equal(getItemMediaAssets(channelId, itemId).length, 1);
    assert.equal(getItemMediaAssets(channelId, itemId).some((a) => a.slotKey === 'cover_image'), false);

    // 3. Xóa nốt tệp còn lại -> thanh tiến trình & tổng quan kênh về 0 sạch sẽ
    await removeItemMediaAsset(channelId, itemId, 'scene_1_video');
    assert.equal(latestItemAssets.length, 0);
    assert.equal(latestChannelAssets.length, 0);

    const progressAfterDeleteAll = buildChannelDriveUploadSummaryProgress({
      channelId,
      itemId
    });
    assert.equal(progressAfterDeleteAll.totalFiles, 0);
    assert.equal(progressAfterDeleteAll.percent, 0);
    assert.equal(progressAfterDeleteAll.phase, 'idle');

    unsubItem();
    unsubChan();
    revokeCachedDriveToken();
    clearDriveFolderCacheForTest();
    clearLocalMediaStoreForTest();
    resetDriveUploadProgressForTest();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U36 — Trình kết xuất Chữ Tiếng Việt (Be Vietnam Pro Canvas): vẽ viền Safe Zone khi xem trước và tuyệt đối không dính dấu gạch Safe Zone lên ảnh kết xuất', () => {
  const createRecorderCtx = () => {
    const strokeRectCalls: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      strokeStyle: unknown;
      lineDash: number[];
    }> = [];
    const fillTextCalls: Array<{ text: string; x: number; y: number }> = [];
    const fillRectCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
    const drawImageCalls: Array<{ argsLen: number }> = [];
    let currentDash: number[] = [];
    let currentStrokeStyle: unknown = '';

    const ctxMock = {
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      fillStyle: '',
      lineWidth: 1,
      get strokeStyle() {
        return currentStrokeStyle;
      },
      set strokeStyle(v: unknown) {
        currentStrokeStyle = v;
      },
      save: () => undefined,
      restore: () => undefined,
      clearRect: () => undefined,
      beginPath: () => undefined,
      fill: () => undefined,
      rect: () => undefined,
      roundRect: () => undefined,
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      measureText: (txt: string) => ({ width: Array.from(txt).length * 20 }),
      setLineDash: (segments: number[]) => {
        currentDash = [...segments];
      },
      strokeRect: (x: number, y: number, w: number, h: number) => {
        strokeRectCalls.push({
          x,
          y,
          w,
          h,
          strokeStyle: currentStrokeStyle,
          lineDash: [...currentDash]
        });
      },
      fillRect: (x: number, y: number, w: number, h: number) => {
        fillRectCalls.push({ x, y, w, h });
      },
      drawImage: (...args: unknown[]) => {
        drawImageCalls.push({ argsLen: args.length });
      },
      strokeText: () => undefined,
      fillText: (text: string, x: number, y: number) => {
        fillTextCalls.push({ text, x, y });
      }
    };

    return {
      ctx: ctxMock as unknown as CanvasRenderingContext2D,
      strokeRectCalls,
      fillTextCalls,
      fillRectCalls,
      drawImageCalls
    };
  };

  const spec = SAFE_ZONES['9:16'];
  const sampleText = 'Bí quyết tối ưu năng suất mỗi ngày';

  // 1. Kiểm tra tính toán tỷ lệ layout cho Preview (0.35) và Export (1.0)
  const previewLayout = computeCanvasTextOverlayLayout({
    spec,
    scale: 0.35,
    overlayTextVi: sampleText,
    textPosition: 'top_safe'
  });
  const exportLayout = computeCanvasTextOverlayLayout({
    spec,
    scale: 1,
    overlayTextVi: sampleText,
    textPosition: 'top_safe'
  });
  assert.equal(previewLayout.targetW, 378);
  assert.equal(previewLayout.targetH, 672);
  assert.equal(exportLayout.targetW, 1080);
  assert.equal(exportLayout.targetH, 1920);
  assert.equal(exportLayout.safeTop, 250);
  assert.equal(exportLayout.safeBottom, 420);
  assert.ok(exportLayout.fontSize > previewLayout.fontSize * 2);

  // 2. Chế độ xem trước với includeSafeZoneGuide = true -> CÓ vẽ đường gạch đứt Safe Zone
  const previewRec = createRecorderCtx();
  renderVietnameseCanvasComposition({
    ctx: previewRec.ctx,
    spec,
    scale: 0.35,
    imgEl: null,
    fitMode: 'center_crop',
    overlayTextVi: sampleText,
    textPosition: 'top_safe',
    includeSafeZoneGuide: true
  });
  assert.equal(
    previewRec.strokeRectCalls.length,
    1,
    'Chế độ xem trước khi bật Safe Zone phải vẽ đúng 1 khung hướng dẫn'
  );
  assert.deepEqual(previewRec.strokeRectCalls[0].lineDash, [5, 4]);
  assert.ok(previewRec.fillTextCalls.length >= 1, 'Chữ tiếng Việt vẫn được vẽ lên xem trước');

  // 3. Chế độ kết xuất ảnh PNG với includeSafeZoneGuide = false -> TUYỆT ĐỐI KHÔNG vẽ Safe Zone lên ảnh xuất
  const exportRec = createRecorderCtx();
  renderVietnameseCanvasComposition({
    ctx: exportRec.ctx,
    spec,
    scale: 1,
    imgEl: null,
    fitMode: 'center_crop',
    overlayTextVi: sampleText,
    textPosition: 'top_safe',
    includeSafeZoneGuide: false
  });
  assert.equal(
    exportRec.strokeRectCalls.length,
    0,
    'Ảnh kết xuất (includeSafeZoneGuide: false) tuyệt đối không được vẽ nét gạch đứt Safe Zone'
  );
  assert.equal(
    exportRec.fillRectCalls.length,
    1,
    'Ảnh kết xuất vẫn vẽ đầy đủ nền ở kích thước 1080x1920'
  );
  assert.equal(exportRec.fillRectCalls[0].w, 1080);
  assert.equal(exportRec.fillRectCalls[0].h, 1920);
  assert.ok(
    exportRec.fillTextCalls.some((c) => c.text.includes('BÍ QUYẾT')),
    'Ảnh kết xuất phải giữ nguyên chữ tiếng Việt có dấu đã viết hoa'
  );
});

test('U37 — Tải ảnh sau khi kết xuất: buildRenderedImageDownloadFileName & resolveDownloadableCanvasAsset xác định đúng ảnh canvas_composite và tên tệp .png', () => {
  assert.equal(
    buildRenderedImageDownloadFileName({
      day: 3,
      slotKey: 'cover_image',
      fileName: 'cover_image_vi_overlay.png'
    }),
    'Ngay03_cover_image_vi_overlay.png'
  );
  assert.equal(
    buildRenderedImageDownloadFileName({
      day: 3,
      slotKey: 'cover_image',
      fileName: 'cover_image_vi_overlay.png',
      driveFileName: 'Ngay03_cover_image_cover_image_vi_overlay.png'
    }),
    'Ngay03_cover_image_cover_image_vi_overlay.png'
  );

  const manualImportedAsset = {
    id: 'a1',
    ownerId: 'local',
    channelId: 'ch1',
    itemId: 'it1',
    outputId: 'o1',
    agentId: 'image_gen' as const,
    sceneNumber: 0,
    slotKey: 'cover_image',
    kind: 'image' as const,
    source: 'manual_imported' as const,
    productionModeAtCreation: 'manual_all' as const,
    fileName: 'raw.png',
    mimeType: 'image/png',
    sizeBytes: 100,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only' as const,
    createdAt: '2026-11-16T00:00:00.000Z',
    updatedAt: '2026-11-16T00:00:00.000Z'
  };

  // Khi mới chỉ có ảnh nhập thô (manual_imported), chưa có ảnh đã kết xuất canvas_composite -> nút tải ảnh kết xuất chưa bật
  const beforeBake = resolveDownloadableCanvasAsset({
    assets: [manualImportedAsset],
    selectedSlotKey: 'cover_image',
    day: 1,
    resolvePreviewUrl: () => 'blob:http://localhost:3000/raw'
  });
  assert.equal(beforeBake.isBakedCanvasComposite, false);
  assert.equal(beforeBake.canDownload, false);

  // Sau khi kết xuất PNG (source: 'canvas_composite') -> bật nút tải ảnh về máy với tên file chuẩn
  const bakedAsset = {
    ...manualImportedAsset,
    id: 'a2',
    source: 'canvas_composite' as const,
    fileName: 'cover_image_vi_overlay.png',
    driveFileName: 'Ngay01_cover_image_vi_overlay.png'
  };
  const afterBake = resolveDownloadableCanvasAsset({
    assets: [bakedAsset],
    selectedSlotKey: 'cover_image',
    day: 1,
    resolvePreviewUrl: () => 'blob:http://localhost:3000/baked'
  });
  assert.equal(afterBake.isBakedCanvasComposite, true);
  assert.equal(afterBake.canDownload, true);
  assert.equal(afterBake.previewUrl, 'blob:http://localhost:3000/baked');
  assert.equal(afterBake.downloadFileName, 'Ngay01_cover_image_vi_overlay.png');
});

test('U38 — Preview ảnh/video Lightbox: buildPreviewableImageVideoAssets & resolveLightboxNavigation lọc đúng ảnh/video, khử trùng theo slotKey và xoay vòng prev/next', () => {
  const baseAsset = {
    ownerId: 'local',
    channelId: 'ch1',
    itemId: 'it1',
    outputId: 'o1',
    productionModeAtCreation: 'manual_all' as const,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only' as const,
    createdAt: '2026-11-16T00:00:00.000Z'
  };

  const assets = [
    {
      ...baseAsset,
      id: 'audio_1',
      agentId: 'video_gen' as const,
      sceneNumber: 1,
      slotKey: 'master_voiceover',
      kind: 'audio' as const,
      source: 'manual_imported' as const,
      fileName: 'voice.wav',
      mimeType: 'audio/wav',
      sizeBytes: 1024,
      updatedAt: '2026-11-16T00:01:00.000Z'
    },
    {
      ...baseAsset,
      id: 'sub_1',
      agentId: 'video_gen' as const,
      sceneNumber: 1,
      slotKey: 'subtitle_srt',
      kind: 'subtitle' as const,
      source: 'manual_imported' as const,
      fileName: 'subs.srt',
      mimeType: 'text/plain',
      sizeBytes: 256,
      updatedAt: '2026-11-16T00:01:00.000Z'
    },
    {
      ...baseAsset,
      id: 'scene1_video_1',
      agentId: 'video_gen' as const,
      sceneNumber: 1,
      slotKey: 'scene_1_video',
      kind: 'video' as const,
      source: 'manual_imported' as const,
      fileName: 'scene1.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 50000,
      updatedAt: '2026-11-16T00:02:00.000Z'
    },
    {
      ...baseAsset,
      id: 'cover_old',
      agentId: 'image_gen' as const,
      sceneNumber: 0,
      slotKey: 'cover_image',
      kind: 'image' as const,
      source: 'manual_imported' as const,
      fileName: 'cover_old.png',
      mimeType: 'image/png',
      sizeBytes: 1200,
      updatedAt: '2026-11-16T00:01:00.000Z'
    },
    {
      ...baseAsset,
      id: 'cover_new',
      agentId: 'image_gen' as const,
      sceneNumber: 0,
      slotKey: 'cover_image',
      kind: 'image' as const,
      source: 'canvas_composite' as const,
      fileName: 'cover_baked.png',
      mimeType: 'image/png',
      sizeBytes: 2400,
      updatedAt: '2026-11-16T00:05:00.000Z'
    },
    {
      ...baseAsset,
      id: 'scene1_img_1',
      agentId: 'image_gen' as const,
      sceneNumber: 1,
      slotKey: 'scene_1_image',
      kind: 'image' as const,
      source: 'manual_imported' as const,
      fileName: 'scene1.png',
      mimeType: 'image/png',
      sizeBytes: 1800,
      updatedAt: '2026-11-16T00:03:00.000Z'
    }
  ];

  // Chỉ giữ lại image & video, khử trùng cover_image lấy bản mới nhất, và sắp xếp scene 0 -> scene 1 (image trước video)
  const gallery = buildPreviewableImageVideoAssets(assets);
  assert.deepEqual(
    gallery.map((a) => a.id),
    ['cover_new', 'scene1_img_1', 'scene1_video_1']
  );

  // 1 item -> prevAsset & nextAsset đều null
  const singleNav = resolveLightboxNavigation({
    items: [gallery[0]],
    activeAssetId: gallery[0].id
  });
  assert.equal(singleNav.activeIndex, 0);
  assert.equal(singleNav.totalCount, 1);
  assert.equal(singleNav.prevAsset, null);
  assert.equal(singleNav.nextAsset, null);

  // 3 items -> xoay vòng tại phần tử đầu & cuối
  const firstNav = resolveLightboxNavigation({
    items: gallery,
    activeAssetId: 'cover_new'
  });
  assert.equal(firstNav.activeAsset?.id, 'cover_new');
  assert.equal(firstNav.activeIndex, 0);
  assert.equal(firstNav.totalCount, 3);
  assert.equal(firstNav.prevAsset?.id, 'scene1_video_1');
  assert.equal(firstNav.nextAsset?.id, 'scene1_img_1');

  const lastNav = resolveLightboxNavigation({
    items: gallery,
    activeAssetId: 'scene1_video_1'
  });
  assert.equal(lastNav.activeIndex, 2);
  assert.equal(lastNav.prevAsset?.id, 'scene1_img_1');
  assert.equal(lastNav.nextAsset?.id, 'cover_new');

  // ID không tồn tại -> activeAsset null
  const missingNav = resolveLightboxNavigation({
    items: gallery,
    activeAssetId: 'non_existent'
  });
  assert.equal(missingNav.activeAsset, null);
  assert.equal(missingNav.activeIndex, -1);
  assert.equal(missingNav.totalCount, 3);
});

test('U39 — Upload file mới ghi đè sạch sẽ lên file cũ trên Google Drive (PATCH in-place, không tạo bản trùng, bền vững qua F5 & fallback khi xóa ngoài)', async () => {
  const memLocal = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => memLocal.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memLocal.set(k, v);
      },
      removeItem: (k: string) => {
        memLocal.delete(k);
      }
    }
  };

  interface MockDriveRecord {
    id: string;
    name: string;
    mimeType: string;
    parents: string[];
    description?: string;
    size: number;
    trashed: boolean;
    patchCount: number;
  }

  const driveFiles = new Map<string, MockDriveRecord>();
  const driveFolders = new Map<string, { id: string; name: string; parents: string[] }>();
  const patchUploadCalls: Array<{ fileId: string; mode: 'multipart' | 'resumable'; hasParentsInBody: boolean }> = [];
  const postCreateFileCalls: string[] = [];
  const trashCalls: string[] = [];
  let folderSeq = 1;
  let fileSeq = 1;
  let force404OnFileId: string | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    // Verify cached folder/file metadata
    if (
      method === 'GET' &&
      urlStr.includes('https://www.googleapis.com/drive/v3/files/') &&
      !urlStr.includes('/drive/v3/files?')
    ) {
      const fid = decodeURIComponent(urlStr.split('/drive/v3/files/')[1].split('?')[0]);
      if (driveFolders.has(fid)) {
        const fld = driveFolders.get(fid)!;
        return new Response(
          JSON.stringify({ id: fld.id, name: fld.name, parents: fld.parents, trashed: false }),
          { status: 200 }
        );
      }
      if (driveFiles.has(fid)) {
        const f = driveFiles.get(fid)!;
        return new Response(
          JSON.stringify({ id: f.id, name: f.name, parents: f.parents, trashed: f.trashed }),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    }

    // List query (folders OR existing files inside folder)
    if (method === 'GET' && urlStr.includes('/drive/v3/files?')) {
      const qParam = new URL(urlStr).searchParams.get('q') || '';
      if (qParam.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        const nameMatch = /name = '([^']+)'/.exec(qParam);
        const parentMatch = /'([^']+)' in parents/.exec(qParam);
        const targetName = nameMatch ? nameMatch[1] : '';
        const targetParent = parentMatch ? parentMatch[1] : 'root';
        const hit = Array.from(driveFolders.values()).find(
          (f) => f.name === targetName && (f.parents[0] || 'root') === targetParent
        );
        return new Response(JSON.stringify({ files: hit ? [hit] : [] }), { status: 200 });
      }
      // File search inside target folder
      const parentMatch = /'([^']+)' in parents/.exec(qParam);
      const targetParent = parentMatch ? parentMatch[1] : '';
      const filesInFolder = Array.from(driveFiles.values()).filter(
        (f) => !f.trashed && f.parents.includes(targetParent)
      );
      return new Response(JSON.stringify({ files: filesInFolder }), { status: 200 });
    }

    // Create folder
    if (method === 'POST' && urlStr === 'https://www.googleapis.com/drive/v3/files') {
      const bodyObj = JSON.parse(String(init?.body || '{}')) as { name: string; parents?: string[] };
      const id = `fld_${folderSeq++}`;
      const rec = { id, name: bodyObj.name, parents: bodyObj.parents || ['root'] };
      driveFolders.set(id, rec);
      return new Response(JSON.stringify(rec), { status: 200 });
    }

    // Overwrite existing file via PATCH /upload/drive/v3/files/{id}
    if (method === 'PATCH' && urlStr.includes('/upload/drive/v3/files/')) {
      const fileId = decodeURIComponent(
        urlStr.split('/upload/drive/v3/files/')[1].split('?')[0]
      );
      if (force404OnFileId && fileId === force404OnFileId) {
        return new Response('File not found', { status: 404 });
      }
      const existing = driveFiles.get(fileId);
      if (!existing || existing.trashed) {
        return new Response('File not found', { status: 404 });
      }

      if (urlStr.includes('uploadType=resumable')) {
        const meta = JSON.parse(String(init?.body || '{}')) as {
          name?: string;
          mimeType?: string;
          description?: string;
          parents?: string[];
        };
        patchUploadCalls.push({
          fileId,
          mode: 'resumable',
          hasParentsInBody: 'parents' in meta
        });
        existing.name = meta.name || existing.name;
        existing.mimeType = meta.mimeType || existing.mimeType;
        existing.description = meta.description ?? existing.description;
        return new Response('', {
          status: 200,
          headers: {
            Location: `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=resumable&session=patch_${fileId}`
          }
        });
      }

      const textBody = init?.body ? await (init.body as Blob).text() : '';
      const metaLineMatch = /Content-Type:\s*application\/json[^\r\n]*\r\n\r\n(\{[^\r\n]+\})/.exec(
        textBody
      );
      const meta = metaLineMatch
        ? (JSON.parse(metaLineMatch[1]) as {
            name?: string;
            mimeType?: string;
            description?: string;
            parents?: string[];
          })
        : {};
      patchUploadCalls.push({
        fileId,
        mode: 'multipart',
        hasParentsInBody: 'parents' in meta
      });
      existing.name = meta.name || existing.name;
      existing.mimeType = meta.mimeType || existing.mimeType;
      existing.description = meta.description ?? existing.description;
      existing.size = (init?.body as Blob)?.size || 256;
      existing.patchCount += 1;
      return new Response(
        JSON.stringify({
          id: existing.id,
          name: existing.name,
          size: String(existing.size),
          mimeType: existing.mimeType,
          trashed: false
        }),
        { status: 200 }
      );
    }

    // Create new file via POST /upload/drive/v3/files
    if (method === 'POST' && urlStr.includes('/upload/drive/v3/files')) {
      const textBody = init?.body ? await (init.body as Blob).text() : '';
      const metaLineMatch = /Content-Type:\s*application\/json[^\r\n]*\r\n\r\n(\{[^\r\n]+\})/.exec(
        textBody
      );
      const meta = metaLineMatch
        ? (JSON.parse(metaLineMatch[1]) as {
            name?: string;
            mimeType?: string;
            parents?: string[];
            description?: string;
          })
        : { name: `new_${fileSeq}`, mimeType: 'application/octet-stream', parents: ['root'] };
      const id = `drv_file_${fileSeq++}`;
      postCreateFileCalls.push(id);
      const rec: MockDriveRecord = {
        id,
        name: meta.name || id,
        mimeType: meta.mimeType || 'application/octet-stream',
        parents: meta.parents || ['root'],
        description: meta.description,
        size: (init?.body as Blob)?.size || 128,
        trashed: false,
        patchCount: 0
      };
      driveFiles.set(id, rec);
      return new Response(
        JSON.stringify({
          id: rec.id,
          name: rec.name,
          size: String(rec.size),
          mimeType: rec.mimeType,
          trashed: false
        }),
        { status: 200 }
      );
    }

    // PUT bytes for resumable PATCH
    if (method === 'PUT' && urlStr.includes('session=patch_')) {
      const fileId = decodeURIComponent(
        urlStr.split('/upload/drive/v3/files/')[1].split('?')[0]
      );
      const existing = driveFiles.get(fileId)!;
      const bodyBlob = init?.body as Blob;
      existing.size = bodyBlob ? bodyBlob.size : existing.size;
      existing.patchCount += 1;
      return new Response(
        JSON.stringify({
          id: existing.id,
          name: existing.name,
          size: String(existing.size),
          mimeType: existing.mimeType,
          trashed: false
        }),
        { status: 200 }
      );
    }

    // Trash old file via PATCH /drive/v3/files/{id}
    if (method === 'PATCH' && urlStr.includes('/drive/v3/files/')) {
      const idPart = decodeURIComponent(urlStr.split('/drive/v3/files/')[1].split('?')[0]);
      trashCalls.push(idPart);
      const rec = driveFiles.get(idPart);
      if (rec) rec.trashed = true;
      return new Response(JSON.stringify({ id: idPart, trashed: true }), { status: 200 });
    }

    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const {
      clearDriveFolderCacheForTest,
      setDriveAccessToken,
      uploadBlobToGoogleDrive
    } = await import('../services/googleDriveService');
    const {
      clearLocalMediaStoreForTest,
      enqueueDriveMediaUpload,
      flushSingleDriveUpload,
      getItemMediaAssets,
      hydrateItemMediaAssetsFromStorage,
      upsertItemMediaAsset
    } = await import('../services/driveUploadQueue');

    clearLocalMediaStoreForTest();
    clearDriveFolderCacheForTest();
    setDriveAccessToken('token_u39_test', 3600);

    const channelId = 'ch_u39';
    const itemId = 'item_u39';
    const channelName = 'Kênh Sạch Đẹp';
    const nowIso = '2026-11-16T02:00:00.000Z';

    // 1. Lần đầu nạp và đồng bộ cover_image -> tạo mới 1 file trên Drive (POST)
    const v1Asset = {
      id: 'asset_cover_v1',
      ownerId: 'local',
      channelId,
      itemId,
      outputId: 'out_1',
      agentId: 'image_gen' as const,
      sceneNumber: 0,
      slotKey: 'cover_image',
      kind: 'image' as const,
      source: 'manual_imported' as const,
      productionModeAtCreation: 'manual_all' as const,
      fileName: 'cover_v1.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      driveFileId: null,
      driveFolderId: null,
      driveWebViewLink: null,
      driveSyncStatus: 'local_only' as const,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const syncedV1 = await enqueueDriveMediaUpload({
      asset: v1Asset,
      blob: new Blob([new Uint8Array(100)], { type: 'image/png' }),
      channelName,
      day: 1,
      topic: 'Ghi đè sạch',
      date: '2026-11-16',
      syncImmediately: true
    });
    assert.equal(postCreateFileCalls.length, 1);
    assert.equal(driveFiles.size, 1);
    const originalDriveFileId = syncedV1.driveFileId!;
    assert.ok(originalDriveFileId);

    // 2. User nạp/kết xuất file MỚI cho cùng slot cover_image (driveFileId = null như MediaStudioWorkspace.tsx!)
    //    Lưu ý: upsertItemMediaAsset + enqueueDriveMediaUpload với syncImmediately: false
    const v2Asset = {
      ...v1Asset,
      id: 'asset_cover_v2',
      source: 'canvas_composite' as const,
      fileName: 'cover_v2_baked.png',
      sizeBytes: 350,
      driveFileId: null,
      driveFolderId: null,
      driveSyncStatus: 'local_only' as const,
      updatedAt: '2026-11-16T02:01:00.000Z'
    };
    upsertItemMediaAsset(v2Asset, new Blob([new Uint8Array(350)], { type: 'image/png' }));
    await enqueueDriveMediaUpload({
      asset: v2Asset,
      blob: new Blob([new Uint8Array(350)], { type: 'image/png' }),
      channelName,
      day: 1,
      topic: 'Ghi đè sạch',
      date: '2026-11-16',
      syncImmediately: false
    });

    // Mô phỏng F5 reload: xóa cache RAM rồi hydrate lại từ localStorage trước khi user bấm Đồng bộ
    const savedMeta = memLocal.get('channel_studio_media_assets_meta_v1')!;
    const savedBlobs = memLocal.get('channel_studio_media_small_blobs_v1')!;
    clearLocalMediaStoreForTest();
    memLocal.set('channel_studio_media_assets_meta_v1', savedMeta);
    memLocal.set('channel_studio_media_small_blobs_v1', savedBlobs);
    await hydrateItemMediaAssetsFromStorage(channelId, itemId);

    const syncedV2 = await flushSingleDriveUpload('asset_cover_v2', {
      channelName,
      day: 1,
      topic: 'Ghi đè sạch',
      date: '2026-11-16'
    });

    // Phải ghi đè TRỰC TIẾP (PATCH) lên đúng originalDriveFileId, KHÔNG gọi POST tạo file thứ 2, KHÔNG vứt Trash!
    assert.equal(postCreateFileCalls.length, 1, 'Không được tạo thêm file mới bằng POST khi ghi đè cùng ô');
    assert.equal(patchUploadCalls.length, 1);
    assert.equal(patchUploadCalls[0].fileId, originalDriveFileId);
    assert.equal(patchUploadCalls[0].mode, 'multipart');
    assert.equal(patchUploadCalls[0].hasParentsInBody, false, 'PATCH metadata không được phép chứa field parents');
    assert.equal(trashCalls.length, 0, 'Ghi đè in-place sạch sẽ không cần đẩy bản cũ vào thùng rác');
    assert.equal(syncedV2.driveFileId, originalDriveFileId);
    assert.equal(syncedV2.driveFileName, 'Ngay01_cover_image_cover_v2_baked.png');
    assert.equal(driveFiles.size, 1);
    assert.equal(driveFiles.get(originalDriveFileId)?.name, 'Ngay01_cover_image_cover_v2_baked.png');
    assert.equal(driveFiles.get(originalDriveFileId)?.patchCount, 1);

    // 3. Kể cả khi gọi trực tiếp uploadBlobToGoogleDrive mà KHÔNG truyền replaceExistingFileId
    //    vào thư mục cũ đã có sẵn file -> tự tìm trong thư mục và PATCH đè lên file cũ thay vì tạo bản mới
    const directRes = await uploadBlobToGoogleDrive({
      blob: new Blob([new Uint8Array(512)], { type: 'image/png' }),
      fileName: 'Ngay01_cover_image_cover_v2_baked.png',
      mimeType: 'image/png',
      folderId: syncedV2.driveFolderId!,
      channelId,
      channelName,
      date: '2026-11-16',
      day: 1,
      fileType: 'image',
      slotKey: 'cover_image'
    });
    assert.equal(directRes.driveFileId, originalDriveFileId);
    assert.equal(postCreateFileCalls.length, 1);
    assert.equal(patchUploadCalls.length, 2);
    assert.equal(driveFiles.size, 1);

    // 4. Test ghi đè Resumable (> 4MB) dùng PATCH resumable + PUT giữ nguyên fileId
    const fiveMbBytes = new Uint8Array(5 * 1024 * 1024);
    const largeRes = await uploadBlobToGoogleDrive({
      blob: new Blob([fiveMbBytes], { type: 'image/png' }),
      fileName: 'Ngay01_cover_image_ultra_hd.png',
      mimeType: 'image/png',
      folderId: syncedV2.driveFolderId!,
      channelId,
      channelName,
      date: '2026-11-16',
      day: 1,
      fileType: 'image',
      slotKey: 'cover_image',
      replaceExistingFileId: originalDriveFileId
    });
    assert.equal(largeRes.driveFileId, originalDriveFileId);
    assert.equal(largeRes.sizeBytes, 5 * 1024 * 1024);
    assert.equal(patchUploadCalls.length, 3);
    assert.equal(patchUploadCalls[2].mode, 'resumable');
    assert.equal(patchUploadCalls[2].hasParentsInBody, false);
    assert.equal(driveFiles.size, 1);

    // 5. Nếu file cũ bị xóa hẳn ngoài Drive (404 khi PATCH) -> tự động fallback tạo file mới (POST)
    force404OnFileId = originalDriveFileId;
    const v3Asset = {
      ...v2Asset,
      id: 'asset_cover_v3',
      fileName: 'cover_v3_recreated.png',
      driveFileId: null,
      driveSyncStatus: 'local_only' as const
    };
    const syncedV3 = await enqueueDriveMediaUpload({
      asset: v3Asset,
      blob: new Blob([new Uint8Array(220)], { type: 'image/png' }),
      channelName,
      day: 1,
      topic: 'Ghi đè sạch',
      date: '2026-11-16',
      syncImmediately: true
    });
    assert.equal(postCreateFileCalls.length, 2);
    assert.notEqual(syncedV3.driveFileId, originalDriveFileId);
    const storedList = getItemMediaAssets(channelId, itemId);
    assert.equal(storedList.length, 1);
    assert.equal(storedList[0].driveFileId, syncedV3.driveFileId);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('U40: Responsive UI/UX helpers split 11 navigation tabs into 4 primary + 7 overflow tabs and govern compact Drive banner visibility', () => {
  const navTabs = [
    { id: 'overview', label: 'Tổng quan' },
    { id: 'channel_profile', label: 'Hồ sơ kênh' },
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'calendar', label: 'Lịch nội dung' },
    { id: 'winning', label: 'Thư viện thắng' },
    { id: 'analytics', label: 'Analytics' },
    { id: 'convert', label: 'Chuyển đổi' },
    { id: 'platforms', label: 'Nền tảng' },
    { id: 'agent_settings', label: 'Cài đặt agent' },
    { id: 'status', label: 'Tình trạng' },
    { id: 'backup', label: 'Sao lưu' }
  ] as const;

  const whenPrimaryActive = resolveMobileNavigationTabs(navTabs, 'pipeline');
  assert.deepEqual(
    whenPrimaryActive.primaryTabs.map((t) => t.id),
    ['pipeline', 'calendar', 'overview', 'channel_profile']
  );
  assert.equal(whenPrimaryActive.overflowTabs.length, 7);
  assert.equal(whenPrimaryActive.isOverflowActive, false);
  assert.equal(whenPrimaryActive.activeOverflowTab, null);

  const whenOverflowActive = resolveMobileNavigationTabs(navTabs, 'analytics');
  assert.equal(whenOverflowActive.isOverflowActive, true);
  assert.equal(whenOverflowActive.activeOverflowTab?.id, 'analytics');
  assert.equal(whenOverflowActive.activeOverflowTab?.label, 'Analytics');

  // Compact Drive Banner progress bar visibility
  assert.equal(
    shouldShowCompactDriveProgress({
      isExpanded: false,
      isUploading: false,
      pendingCount: 0,
      isSyncing: false
    }),
    false
  );
  assert.equal(
    shouldShowCompactDriveProgress({
      isExpanded: false,
      isUploading: true,
      pendingCount: 1,
      isSyncing: false
    }),
    true
  );
  assert.equal(
    shouldShowCompactDriveProgress({
      isExpanded: true,
      isUploading: false,
      pendingCount: 0,
      isSyncing: false
    }),
    true
  );

  const summary = formatCompactDriveBannerSummaryVi({
    channelFolderName: 'Kenh_Review_Sach',
    activeDateFolderName: '2026-11-17',
    statusPrefix: '02_Draft',
    syncedCount: 4,
    totalAssetsCount: 5,
    formattedTotalSizeVi: '12.4 MB',
    formattedStorageQuotaVi: '50 GB'
  });
  assert.equal(
    summary,
    'Kenh_Review_Sach / 2026-11-17 · [02_Draft] · 4/5 tệp (12.4 MB / 50 GB)'
  );
});


