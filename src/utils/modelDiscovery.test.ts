import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDiscoveredModels,
  normalizeModelId,
  recommendModelTiersFromAvailable,
  RawGeminiApiModel
} from './modelDiscovery';
import {
  DEFAULT_AGENTS_CONFIG,
  PLATFORM_PROFILE_DRAFT_INSTRUCTION,
  getEffectiveAgentConfig
} from '../config/agents.config';
import { OPTIMIZATION_CONSTANTS } from '../config/optimization.config';
import { AgentId } from '../types/domain';

test('normalizeModelId strips models/ prefix and whitespace', () => {
  assert.equal(normalizeModelId('models/gemini-4-neon'), 'gemini-4-neon');
  assert.equal(normalizeModelId('  MODELS/gemini-3.1-flash-lite  '), 'gemini-3.1-flash-lite');
  assert.equal(normalizeModelId('gemini-4-hydrogen'), 'gemini-4-hydrogen');
});

test('Profile A (Full Paid Gemini 4 key): classifies media/deprecated separately and recommends Neon / Hydrogen / 3.1-flash-lite', () => {
  const raw: RawGeminiApiModel[] = [
    {
      name: 'models/gemini-4-neon',
      displayName: 'Gemini 4 Neon',
      description: 'Flagship reasoning model',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent', 'countTokens']
    },
    {
      name: 'models/gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      description: 'Fast next-gen model',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent', 'countTokens']
    },
    {
      name: 'models/gemini-3.1-flash-lite',
      displayName: 'Gemini 3.1 Flash Lite',
      description: 'Ultra-light high throughput model',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-2.0-flash',
      displayName: 'Gemini 2.0 Flash',
      description: 'Legacy deprecated model',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 8_192,
      supportedActions: ['generateContent']
    },
    {
      name: 'models/imagen-4.0-generate-001',
      displayName: 'Imagen 4',
      description: 'Image generation model',
      supportedActions: ['predict']
    },
    {
      name: 'models/veo-3.0-generate-001',
      displayName: 'Veo 3',
      description: 'Video generation model',
      supportedActions: ['predictLongRunning']
    },
    {
      name: 'models/text-embedding-004',
      displayName: 'Text Embedding 004',
      description: 'Embedding model',
      supportedActions: ['embedContent']
    }
  ];

  const classified = classifyDiscoveredModels(raw);
  const byId = new Map(classified.map((m) => [m.id, m]));
  assert.equal(byId.get('gemini-4-neon')?.category, 'text_agent');
  assert.equal(byId.get('gemini-4-neon')?.requiresPaidKey, true);
  assert.equal(byId.get('gemini-4-neon')?.omitTemperature, true);
  assert.equal(byId.get('imagen-4.0-generate-001')?.category, 'media_or_specialized');
  assert.equal(byId.get('veo-3.0-generate-001')?.category, 'media_or_specialized');
  assert.equal(byId.get('text-embedding-004')?.category, 'media_or_specialized');
  assert.equal(byId.get('gemini-2.0-flash')?.deprecated, true);

  const rec = recommendModelTiersFromAvailable({
    models: classified,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-hydrogen',
      modelLite: 'gemini-3.1-flash-lite'
    }
  });

  assert.equal(rec.recommendations.MODEL_PRO.recommendedModel, 'gemini-4-neon');
  assert.equal(rec.recommendations.MODEL_FLASH.recommendedModel, 'gemini-4-hydrogen');
  assert.equal(rec.recommendations.MODEL_LITE.recommendedModel, 'gemini-3.1-flash-lite');
  assert.equal(rec.recommendations.MODEL_PRO.currentAvailableOnKey, true);
  assert.equal(rec.recommendations.MODEL_PRO.matchesRecommendation, true);
  assert.equal(rec.recommendations.MODEL_FLASH.matchesRecommendation, true);
  assert.equal(rec.recommendations.MODEL_LITE.matchesRecommendation, true);
  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_PRO="gemini-4-neon"'));
  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_FLASH="gemini-4-hydrogen"'));
  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_LITE="gemini-3.1-flash-lite"'));
});

test('Profile B (Hydrogen-only key): flags missing gemini-4-neon and recommends Hydrogen + 2.5-flash-lite', () => {
  const raw: RawGeminiApiModel[] = [
    {
      name: 'models/gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-3-flash-preview',
      displayName: 'Gemini 3 Flash Preview',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-2.5-flash-lite',
      displayName: 'Gemini 2.5 Flash Lite',
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedActions: ['generateContent']
    }
  ];

  const classified = classifyDiscoveredModels(raw);
  const rec = recommendModelTiersFromAvailable({
    models: classified,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-hydrogen',
      modelLite: 'gemini-3.1-flash-lite'
    }
  });

  assert.equal(rec.recommendations.MODEL_PRO.currentAvailableOnKey, false);
  assert.equal(rec.recommendations.MODEL_PRO.recommendedModel, 'gemini-4-hydrogen');
  assert.equal(rec.recommendations.MODEL_FLASH.recommendedModel, 'gemini-4-hydrogen');
  assert.equal(rec.recommendations.MODEL_LITE.currentAvailableOnKey, false);
  assert.equal(rec.recommendations.MODEL_LITE.recommendedModel, 'gemini-2.5-flash-lite');
});

test('Profile C (Gemini 3 / 2.5 key): recommends 3.1-pro-preview / 3-flash-preview / 2.5-flash', () => {
  const raw: RawGeminiApiModel[] = [
    {
      name: 'models/gemini-3.1-pro-preview',
      displayName: 'Gemini 3.1 Pro Preview',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-3-flash-preview',
      displayName: 'Gemini 3 Flash Preview',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      supportedActions: ['generateContent']
    }
  ];

  const classified = classifyDiscoveredModels(raw);
  const rec = recommendModelTiersFromAvailable({
    models: classified,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-hydrogen',
      modelLite: 'gemini-3.1-flash-lite'
    }
  });

  assert.equal(rec.recommendations.MODEL_PRO.recommendedModel, 'gemini-3.1-pro-preview');
  assert.equal(rec.recommendations.MODEL_FLASH.recommendedModel, 'gemini-3-flash-preview');
  assert.equal(rec.recommendations.MODEL_LITE.recommendedModel, 'gemini-3-flash-preview');
});

test('System Prompt v8-precision-craft & 3-tier Agent defaults + Economy Mode are consistent across all 13 agents', () => {
  assert.equal(OPTIMIZATION_CONSTANTS.SYSTEM_INSTRUCTION_VERSION, 'v8-precision-craft');
  const allIds = Object.keys(DEFAULT_AGENTS_CONFIG) as AgentId[];
  assert.equal(allIds.length, 13);

  const counts = { MODEL_PRO: 0, MODEL_FLASH: 0, MODEL_LITE: 0 };
  for (const id of allIds) {
    const cfg = DEFAULT_AGENTS_CONFIG[id];
    counts[cfg.model] += 1;
    assert.ok(cfg.systemInstruction.includes('<role>'), `${id} missing <role>`);
    assert.ok(cfg.systemInstruction.includes('<core_rules>'), `${id} missing <core_rules>`);
    assert.ok(cfg.systemInstruction.includes('<quality_bar>'), `${id} missing <quality_bar>`);
    assert.ok(cfg.systemInstruction.includes('<output_rules>'), `${id} missing <output_rules>`);
  }

  assert.equal(counts.MODEL_PRO, 6);
  assert.equal(counts.MODEL_FLASH, 5);
  assert.equal(counts.MODEL_LITE, 2);

  assert.ok(PLATFORM_PROFILE_DRAFT_INSTRUCTION.includes('<role>'));
  assert.ok(PLATFORM_PROFILE_DRAFT_INSTRUCTION.includes('<output_rules>'));

  // Economy Mode 3-tier routing: Strategy & QA stay PRO, Packaging/Production/Post Publisher -> LITE, others -> FLASH
  assert.equal(getEffectiveAgentConfig('strategy', undefined, { economyMode: true }).modelKey, 'MODEL_PRO');
  assert.equal(getEffectiveAgentConfig('qa', undefined, { economyMode: true }).modelKey, 'MODEL_PRO');
  assert.equal(getEffectiveAgentConfig('packaging', undefined, { economyMode: true }).modelKey, 'MODEL_LITE');
  assert.equal(getEffectiveAgentConfig('production', undefined, { economyMode: true }).modelKey, 'MODEL_LITE');
  assert.equal(getEffectiveAgentConfig('post_publisher', undefined, { economyMode: true }).modelKey, 'MODEL_LITE');
  assert.equal(getEffectiveAgentConfig('script', undefined, { economyMode: true }).modelKey, 'MODEL_FLASH');

  // Non-destructive Prompt v3 override detection
  const customized = getEffectiveAgentConfig('script', {
    systemInstruction: 'Custom old prompt v1',
    model: 'MODEL_PRO',
    temperature: 0.7,
    search: false,
    thinkingLevel: 'high'
  });
  assert.equal(customized.hasCustomInstructionOverride, true);
  assert.equal(customized.systemInstruction, 'Custom old prompt v1');

  const untouched = getEffectiveAgentConfig('script');
  assert.equal(untouched.hasCustomInstructionOverride, false);
});

test('Image model discovery detects Nano Banana / Gemini Image models and recommends MODEL_IMAGE', () => {
  const raw: RawGeminiApiModel[] = [
    {
      name: 'models/gemini-4-neon',
      displayName: 'Gemini 4 Neon',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-2.5-flash-image',
      displayName: 'Nano Banana',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-3-pro-image',
      displayName: 'Nano Banana Pro',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-nano-banana-2.1',
      displayName: 'Nano Banana 2.1',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-embedding-001',
      displayName: 'Gemini Embedding 001',
      supportedActions: ['embedContent']
    }
  ];

  const classified = classifyDiscoveredModels(raw);
  const byId = new Map(classified.map((m) => [m.id, m]));
  assert.equal(byId.get('gemini-nano-banana-2.1')?.isImageGenerationModel, true);
  assert.equal(byId.get('gemini-3-pro-image')?.isImageGenerationModel, true);
  assert.equal(byId.get('gemini-2.5-flash-image')?.isImageGenerationModel, true);
  assert.equal(byId.get('gemini-4-neon')?.isImageGenerationModel, false);
  assert.equal(byId.get('gemini-embedding-001')?.isImageGenerationModel, false);

  const rec = recommendModelTiersFromAvailable({
    models: classified,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-neon',
      modelLite: 'gemini-4-neon',
      modelImage: 'gemini-3-pro-image'
    }
  });
  assert.equal(rec.recommendations.MODEL_IMAGE.currentAvailableOnKey, true);
  assert.equal(rec.recommendations.MODEL_IMAGE.recommendedModel, 'gemini-nano-banana-2.1');
  assert.equal(rec.recommendations.MODEL_IMAGE.matchesRecommendation, false);
  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_IMAGE="gemini-nano-banana-2.1"'));
});

test('TTS & Music model discovery classifies Gemini TTS & Lyria models, ranks highest quality first, and builds 6-line .env snippet', () => {
  const rawWithAudio: RawGeminiApiModel[] = [
    {
      name: 'models/gemini-4-neon',
      displayName: 'Gemini 4 Neon',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-nano-banana-2.1',
      displayName: 'Nano Banana 2.1',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-2.5-flash-preview-tts',
      displayName: 'Gemini 2.5 Flash TTS',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-3.8-flash-lite-tts',
      displayName: 'Gemini 3.8 Flash Lite TTS',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/gemini-3.8-flash-tts',
      displayName: 'Gemini 3.8 Flash TTS',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/lyria-3-clip-preview',
      displayName: 'Lyria 3 Clip Preview',
      supportedActions: ['generateContent']
    },
    {
      name: 'models/lyria-3-pro-preview',
      displayName: 'Lyria 3 Pro Preview',
      supportedActions: ['generateContent']
    }
  ];

  const classified = classifyDiscoveredModels(rawWithAudio);
  const byId = new Map(classified.map((m) => [m.id, m]));
  assert.equal(byId.get('gemini-3.8-flash-tts')?.isTtsModel, true);
  assert.equal(byId.get('gemini-3.8-flash-lite-tts')?.isTtsModel, true);
  assert.equal(byId.get('gemini-2.5-flash-preview-tts')?.isTtsModel, true);
  assert.equal(byId.get('gemini-4-neon')?.isTtsModel, false);
  assert.equal(byId.get('lyria-3-pro-preview')?.isMusicModel, true);
  assert.equal(byId.get('lyria-3-clip-preview')?.isMusicModel, true);
  assert.equal(byId.get('gemini-4-neon')?.isMusicModel, false);

  const rec = recommendModelTiersFromAvailable({
    models: classified,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-neon',
      modelLite: 'gemini-4-neon',
      modelImage: 'gemini-nano-banana-2.1',
      modelTts: 'gemini-3.8-flash-lite-tts',
      modelMusic: 'lyria-3-clip-preview'
    }
  });

  assert.equal(rec.recommendations.MODEL_TTS.currentAvailableOnKey, true);
  assert.equal(rec.recommendations.MODEL_TTS.recommendedModel, 'gemini-3.8-flash-tts');
  assert.equal(rec.recommendations.MODEL_TTS.matchesRecommendation, false);
  assert.equal(rec.recommendations.MODEL_MUSIC.currentAvailableOnKey, true);
  assert.equal(rec.recommendations.MODEL_MUSIC.recommendedModel, 'lyria-3-pro-preview');
  assert.equal(rec.recommendations.MODEL_MUSIC.matchesRecommendation, false);

  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_TTS="gemini-3.8-flash-tts"'));
  assert.ok(rec.suggestedEnvSnippet.includes('MODEL_MUSIC="lyria-3-pro-preview"'));

  // When key does NOT list any TTS or Lyria models, recommendedModel is null and .env snippet keeps current configured defaults
  const rawWithoutAudio = rawWithAudio.filter(
    (m) => !(m.name || '').includes('-tts') && !(m.name || '').includes('lyria-')
  );
  const classifiedNoAudio = classifyDiscoveredModels(rawWithoutAudio);
  const recNoAudio = recommendModelTiersFromAvailable({
    models: classifiedNoAudio,
    currentConfig: {
      modelPro: 'gemini-4-neon',
      modelFlash: 'gemini-4-neon',
      modelLite: 'gemini-4-neon',
      modelImage: 'gemini-nano-banana-2.1',
      modelTts: 'gemini-3.8-flash-lite-tts',
      modelMusic: 'lyria-3-clip-preview'
    }
  });
  assert.equal(recNoAudio.recommendations.MODEL_TTS.currentAvailableOnKey, false);
  assert.equal(recNoAudio.recommendations.MODEL_TTS.recommendedModel, null);
  assert.equal(recNoAudio.recommendations.MODEL_MUSIC.currentAvailableOnKey, false);
  assert.equal(recNoAudio.recommendations.MODEL_MUSIC.recommendedModel, null);
  assert.ok(recNoAudio.suggestedEnvSnippet.includes('MODEL_TTS="gemini-3.8-flash-lite-tts"'));
  assert.ok(recNoAudio.suggestedEnvSnippet.includes('MODEL_MUSIC="lyria-3-clip-preview"'));
});

