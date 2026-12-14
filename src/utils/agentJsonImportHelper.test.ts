import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  AgentId,
  AgentOutput,
  Channel,
  ChannelCharacter,
  ChannelLocation
} from '../types/domain';
import { getAgentResponseSchema } from '../server/schemas';
import { computeEffectiveOutputStatus } from '../lib/data/schemas';
import { buildRevisionContextPayload } from './agentRevisionHelper';
import {
  computeAgentUpstreamSyncState,
  extractAgentManualImportMeta
} from './agentSyncNoticeHelper';
import { computeItemScriptSyncStatus } from './pipelineConsistencyAuditor';
import {
  attachManualImportMetaToResult,
  buildManualImportOutputMetadata,
  evaluateActiveRunImportGuard,
  generateAgentJsonTemplate,
  generateAgentJsonTemplateString,
  IMPORT_PAYLOAD_LIMITS,
  parseAndValidateImportedAgentJson,
  prettifyRawAgentJson,
  resolveDefaultApproveImmediately,
  selectExcessUnapprovedOutputIds,
  stripJsonBomAndMarkdownFences
} from './agentJsonImportHelper';

const ALL_13_AGENTS: AgentId[] = [
  'research',
  'strategy',
  'planner',
  'script',
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher',
  'analytics',
  'adapter'
];

function makeTestChannel(platformId = 'tiktok'): Pick<Channel, 'id' | 'platformId'> {
  return { id: 'ch_test', platformId };
}

function makeOutput(
  overrides: Partial<AgentOutput> & Pick<AgentOutput, 'id' | 'agentId' | 'version' | 'status'>
): AgentOutput {
  return {
    ownerId: 'u_test',
    channelId: 'ch_test',
    itemId: null,
    inherited: false,
    notes: '',
    contextSent: '',
    platformIdAtCreation: 'tiktok',
    result: {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: '2026-12-01T10:00:00.000Z',
    approvedAt: overrides.status === 'approved' ? '2026-12-01T10:05:00.000Z' : null,
    ...overrides
  };
}

test('P1.1 — Server schema parity: getAgentResponseSchema covers all 13 agents + platform_profile_draft and strips sampleValue', () => {
  const hasSampleValueKey = (obj: unknown): boolean => {
    if (!obj || typeof obj !== 'object') return false;
    if (Array.isArray(obj)) return obj.some(hasSampleValueKey);
    const rec = obj as Record<string, unknown>;
    if ('sampleValue' in rec) return true;
    return Object.values(rec).some(hasSampleValueKey);
  };

  assert.equal(getAgentResponseSchema('research', 'ping'), undefined);

  const draftSchema = getAgentResponseSchema('research', 'platform_profile_draft');
  assert.ok(draftSchema, 'platform_profile_draft schema must exist');
  assert.equal(hasSampleValueKey(draftSchema), false, 'Gemini schema must strip sampleValue');

  for (const agentId of ALL_13_AGENTS) {
    const schema = getAgentResponseSchema(agentId);
    assert.ok(schema, `Gemini schema must exist for ${agentId}`);
    assert.equal(schema.type, 'OBJECT', `${agentId} root type must be OBJECT`);
    assert.ok(schema.properties?.core, `${agentId} must have properties.core`);
    assert.ok(schema.properties?.platform, `${agentId} must have properties.platform`);
    assert.equal(
      hasSampleValueKey(schema),
      false,
      `${agentId} Gemini schema must not leak client-only sampleValue`
    );
  }
});

test('P2.1 — Step 1 & 2: strip BOM, markdown fences with chat commentary, preserve Vietnamese UTF-8, and catch malformed JSON', () => {
  const rawWithBomAndChat = `\uFEFFDưới đây là JSON kịch bản tiếng Việt có dấu:\n\n\`\`\`json\n${generateAgentJsonTemplateString('packaging')}\n\`\`\`\nChúc bạn sản xuất thành công!`;

  const stripped = stripJsonBomAndMarkdownFences(rawWithBomAndChat);
  assert.ok(stripped.startsWith('{') && stripped.endsWith('}'));
  assert.ok(!stripped.includes('\uFEFF'));

  const res = parseAndValidateImportedAgentJson({
    rawText: rawWithBomAndChat,
    agentId: 'packaging',
    itemId: 'item_1'
  });
  assert.equal(res.ok, true);
  assert.equal(res.errors.length, 0);
  assert.ok(
    String(res.normalizedPayload?.platform.cover_text || '').includes('ảnh bìa'),
    'Vietnamese diacritics must stay intact'
  );

  const pretty = prettifyRawAgentJson(rawWithBomAndChat);
  assert.equal(pretty.ok, true);

  const malformed = parseAndValidateImportedAgentJson({
    rawText: '{"core": {"summary": "Thiếu ngoặc cuối"',
    agentId: 'packaging'
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.errors[0]?.code, 'SYNTAX_ERROR');
  assert.match(malformed.errors[0]?.messageVi || '', /cú pháp JSON/i);

  const rootArray = parseAndValidateImportedAgentJson({
    rawText: '[1, 2, 3]',
    agentId: 'packaging'
  });
  assert.equal(rootArray.ok, false);
  assert.equal(rootArray.errors[0]?.code, 'TYPE_MISMATCH');
});

test('P2.2 — Round-trip invariant: generated JSON templates for all 13 agents (+ REPURPOSE & MIGRATE) pass validation with 0 errors', () => {
  for (const agentId of ALL_13_AGENTS) {
    if (agentId === 'adapter') {
      for (const mode of ['REPURPOSE', 'MIGRATE'] as const) {
        const raw = generateAgentJsonTemplateString('adapter', mode);
        const res = parseAndValidateImportedAgentJson({
          rawText: raw,
          agentId: 'adapter',
          adapterMode: mode
        });
        assert.equal(
          res.ok,
          true,
          `Adapter (${mode}) template must pass validation, errors: ${JSON.stringify(res.errors)}`
        );
        assert.equal(res.errors.length, 0);
      }
      continue;
    }

    const raw = generateAgentJsonTemplateString(agentId);
    const res = parseAndValidateImportedAgentJson({
      rawText: raw,
      agentId,
      itemId: ['research', 'strategy', 'planner', 'analytics'].includes(agentId) ? null : 'item_1'
    });
    assert.equal(
      res.ok,
      true,
      `Template for ${agentId} must pass validation, errors: ${JSON.stringify(res.errors)}`
    );
    assert.equal(res.errors.length, 0);
    assert.ok(res.preview, `Template for ${agentId} must produce preview summary`);
  }
});

test('P2.3 — Pipeline order: legacy aliases mapped -> defaults auto-filled -> extra keys allowed -> deep schema validated', () => {
  // Legacy image_gen payload using scene_image_prompts, thumbnail_prompts, visual_concept, shot_id,
  // missing assumptions/verify_next/sources, AND carrying an extra user key `external_tool_tag`
  const legacyImageGenJson = JSON.stringify({
    core: {
      visual_concept: 'Warm cozy Vietnamese apartment',
      color_palette: ['#F5E6D3', '#2B3A42'],
      character_consistency_notes: 'Giữ đúng ngoại hình nhân vật',
      cast_sheet: [],
      scene_bible: [],
      external_tool_tag: 'generated-by-custom-script'
    },
    platform: {
      thumbnail_prompts: [
        {
          aspect_ratio: '9:16',
          prompt_en: 'Close-up cinematic still, no text',
          overlay_text_vi: 'Tiêu đề bìa',
          text_position: 'top_safe',
          safe_zone_note: 'Top margin clear'
        }
      ],
      scene_image_prompts: [
        {
          scene: 'Cảnh 1',
          shot_id: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          prompt_en: 'Wide shot living room, warm light, no text',
          overlay_text_vi: 'Cảnh mở đầu',
          text_position: 'bottom_safe',
          purpose: 'Thiết lập bối cảnh'
        }
      ],
      extra_custom_field: 'allowed-on-client'
    }
  });

  const res = parseAndValidateImportedAgentJson({
    rawText: legacyImageGenJson,
    agentId: 'image_gen',
    itemId: 'item_1'
  });

  assert.equal(res.ok, true, `Legacy alias payload should pass, got: ${JSON.stringify(res.errors)}`);
  assert.deepEqual(res.autoFilledDefaults, ['assumptions: []', 'verify_next: []', 'sources: []']);
  assert.equal(res.normalizedPayload?.core.external_tool_tag, 'generated-by-custom-script');
  assert.equal(res.normalizedPayload?.platform.extra_custom_field, 'allowed-on-client');
  const scenes = res.normalizedPayload?.platform.scene_images as Array<Record<string, unknown>>;
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].shot_code, '1A');
});

test('P2.4 — Deep Vietnamese field-path errors for nested missing/mistyped fields & domain invariants', () => {
  // Script missing dialogue_lines[1].line_vi and invalid script_mode
  const badScript = generateAgentJsonTemplate('script');
  const plat = badScript.platform as Record<string, unknown>;
  plat.dialogue_lines = [
    { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Lan', line_vi: 'Câu 1 hợp lệ' },
    { scene_no: 2, speaker_code: 'CHAR_02', speaker_name: 'Minh' } // missing line_vi!
  ];

  const resScript = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(badScript),
    agentId: 'script',
    itemId: 'item_1'
  });
  assert.equal(resScript.ok, false);
  const missingLineErr = resScript.errors.find((e) => e.path === 'platform.dialogue_lines[1].line_vi');
  assert.ok(missingLineErr, `Expected exact path error, got: ${JSON.stringify(resScript.errors)}`);
  assert.match(missingLineErr.messageVi, /platform\.dialogue_lines\[1\]\.line_vi bị thiếu/);

  // dialogue_screenplay with empty dialogue_lines triggers domain invariant
  const emptyDialogueScript = generateAgentJsonTemplate('script');
  (emptyDialogueScript.core as Record<string, unknown>).script_mode = 'dialogue_screenplay';
  (emptyDialogueScript.platform as Record<string, unknown>).dialogue_lines = [];
  const resEmptyDlg = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(emptyDialogueScript),
    agentId: 'script',
    itemId: 'item_1'
  });
  assert.equal(resEmptyDlg.ok, false);
  assert.ok(resEmptyDlg.errors.some((e) => e.path === 'platform.dialogue_lines' && e.code === 'EMPTY_REQUIRED_ARRAY'));

  // QA with out-of-range score and string type mismatch
  const badQa = generateAgentJsonTemplate('qa');
  const qaScores = (badQa.platform as Record<string, unknown>).scores as Record<string, unknown>;
  qaScores.appeal = '9.5';
  qaScores.policy = 15;
  const resQa = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(badQa),
    agentId: 'qa',
    itemId: 'item_1'
  });
  assert.equal(resQa.ok, false);
  assert.ok(resQa.errors.some((e) => e.path === 'platform.scores.appeal' && e.code === 'TYPE_MISMATCH'));
  assert.ok(resQa.errors.some((e) => e.path === 'platform.scores.policy' && e.code === 'DOMAIN_INVARIANT'));
});

test('P2.5 — Adapter branch mismatch (REPURPOSE vs MIGRATE) returns blocking ADAPTER_MODE_MISMATCH error', () => {
  const migrateJson = generateAgentJsonTemplateString('adapter', 'MIGRATE');
  const wrongTabRepurpose = parseAndValidateImportedAgentJson({
    rawText: migrateJson,
    agentId: 'adapter',
    adapterMode: 'REPURPOSE'
  });
  assert.equal(wrongTabRepurpose.ok, false);
  assert.ok(
    wrongTabRepurpose.errors.some((e) => e.code === 'ADAPTER_MODE_MISMATCH'),
    `Expected ADAPTER_MODE_MISMATCH, got: ${JSON.stringify(wrongTabRepurpose.errors)}`
  );

  const repurposeJson = generateAgentJsonTemplateString('adapter', 'REPURPOSE');
  const wrongTabMigrate = parseAndValidateImportedAgentJson({
    rawText: repurposeJson,
    agentId: 'adapter',
    adapterMode: 'MIGRATE'
  });
  assert.equal(wrongTabMigrate.ok, false);
  assert.ok(wrongTabMigrate.errors.some((e) => e.code === 'ADAPTER_MODE_MISMATCH'));
});

test('P2.6 — IMAGE_VIDEO_SHOT_DRIFT checks scene count, shot_code/shot_id mismatch, and characters_present drift against approved 6a', () => {
  const approvedImage6a = makeOutput({
    id: 'out_6a_v1',
    agentId: 'image_gen',
    itemId: 'item_1',
    version: 1,
    status: 'approved',
    result: {
      core: {},
      platform: {
        scene_images: [
          { scene: 1, shot_code: '1A', characters_present: ['CHAR_01', 'CHAR_02'] },
          { scene: 2, shot_code: '2A', characters_present: ['CHAR_01'] }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });

  // Case A: aligned 1-1 -> 0 drift warnings
  const alignedVideo = generateAgentJsonTemplate('video_gen');
  (alignedVideo.platform as Record<string, unknown>).scene_clips = [
    {
      scene: 1,
      shot_code: '1A',
      characters_present: ['CHAR_01', 'CHAR_02'],
      duration_sec: 5,
      camera_movement: 'Static',
      motion_prompt_en: 'Natural conversation',
      speech_mode: 'on_camera_lipsync',
      speaker_code: 'CHAR_01',
      delivery_tone_en: 'calm',
      spoken_line_vi: 'Chào bạn',
      on_screen_caption_vi: 'Chào bạn'
    },
    {
      scene: 2,
      shot_id: '2A', // legacy shot_id alias normalized to shot_code!
      characters_present: ['CHAR_01'],
      duration_sec: 5,
      camera_movement: 'Push in',
      motion_prompt_en: 'Close reaction',
      speech_mode: 'on_camera_lipsync',
      speaker_code: 'CHAR_01',
      delivery_tone_en: 'warm',
      spoken_line_vi: 'Cảm ơn nhé',
      on_screen_caption_vi: 'Cảm ơn nhé'
    }
  ];
  const resAligned = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(alignedVideo),
    agentId: 'video_gen',
    itemId: 'item_1',
    allChannelOutputs: [approvedImage6a]
  });
  assert.equal(resAligned.ok, true);
  assert.equal(
    resAligned.warnings.filter((w) => w.code === 'IMAGE_VIDEO_SHOT_DRIFT').length,
    0,
    'Aligned 6b must produce 0 IMAGE_VIDEO_SHOT_DRIFT warnings'
  );

  // Case B: count mismatch + extra shot 3B + missing shot 2A + character mismatch on 1A
  const driftedVideo = generateAgentJsonTemplate('video_gen');
  (driftedVideo.platform as Record<string, unknown>).scene_clips = [
    {
      scene: 1,
      shot_code: '1A',
      characters_present: ['CHAR_01', 'CHAR_03'], // CHAR_03 instead of CHAR_02
      duration_sec: 5,
      camera_movement: 'Static',
      motion_prompt_en: 'Talking',
      speech_mode: 'on_camera_lipsync',
      speaker_code: 'CHAR_01',
      delivery_tone_en: 'calm',
      spoken_line_vi: 'Xin chào',
      on_screen_caption_vi: 'Xin chào'
    },
    {
      scene: 3,
      shot_code: '3B', // extra shot not in 6a
      characters_present: ['CHAR_01'],
      duration_sec: 5,
      camera_movement: 'Pan',
      motion_prompt_en: 'Walking',
      speech_mode: 'silent',
      speaker_code: 'NARRATOR',
      delivery_tone_en: 'none',
      spoken_line_vi: '',
      on_screen_caption_vi: ''
    },
    {
      scene: 4,
      shot_code: '4A',
      characters_present: ['CHAR_01'],
      duration_sec: 5,
      camera_movement: 'Pan',
      motion_prompt_en: 'Closing',
      speech_mode: 'silent',
      speaker_code: 'NARRATOR',
      delivery_tone_en: 'none',
      spoken_line_vi: '',
      on_screen_caption_vi: ''
    }
  ];

  const resDrifted = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(driftedVideo),
    agentId: 'video_gen',
    itemId: 'item_1',
    allChannelOutputs: [approvedImage6a]
  });
  assert.equal(resDrifted.ok, true, 'IMAGE_VIDEO_SHOT_DRIFT is non-blocking warning');
  const driftWarnings = resDrifted.warnings.filter((w) => w.code === 'IMAGE_VIDEO_SHOT_DRIFT');
  assert.ok(driftWarnings.some((w) => w.messageVi.includes('Số cảnh trong JSON 6b (3 cảnh) không khớp với 6a đang duyệt (2 cảnh)')));
  assert.ok(driftWarnings.some((w) => w.messageVi.includes('Thiếu clip 6b cho các cảnh đã có ở 6a: 2A')));
  assert.ok(driftWarnings.some((w) => w.messageVi.includes('JSON 6b có mã cảnh chưa tồn tại ở 6a: 3B, 4A')));
  assert.ok(driftWarnings.some((w) => w.messageVi.includes('Cảnh 1A lệch nhân vật giữa 6a (CHAR_01, CHAR_02) và 6b (CHAR_01, CHAR_03)')));
});

test('P2.7 — Guardrails: CHAR_xx/LOC_xx Bible warnings, payload size/base64 block, active runs, and Planner safety default', () => {
  const bibleChars: ChannelCharacter[] = [
    {
      id: 'c1',
      ownerId: 'u',
      channelId: 'ch_test',
      code: 'CHAR_01',
      name: 'Lan',
      roleVi: 'Chính',
      visualDnaVi: 'Nữ',
      visualDnaEn: 'woman',
      defaultOutfitEn: 'shirt',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    }
  ];
  const bibleLocs: ChannelLocation[] = [
    {
      id: 'l1',
      ownerId: 'u',
      channelId: 'ch_test',
      code: 'LOC_01',
      nameVi: 'Phòng khách',
      settingDnaVi: 'Phòng khách',
      settingDnaEn: 'living room',
      lightingTimeEn: 'day',
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    }
  ];

  const imgTemplate = generateAgentJsonTemplate('image_gen');
  ((imgTemplate.platform as Record<string, unknown>).scene_images as Array<Record<string, unknown>>)[0].characters_present = ['CHAR_01', 'CHAR_99'];
  ((imgTemplate.platform as Record<string, unknown>).scene_images as Array<Record<string, unknown>>)[0].location_id = 'LOC_99';

  const resBible = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(imgTemplate),
    agentId: 'image_gen',
    itemId: 'item_1',
    channelCharacters: bibleChars,
    channelLocations: bibleLocs
  });
  assert.equal(resBible.ok, true);
  assert.ok(resBible.warnings.some((w) => w.code === 'UNKNOWN_CHARACTER_CODE' && w.messageVi.includes('CHAR_99')));
  assert.ok(resBible.warnings.some((w) => w.code === 'UNKNOWN_LOCATION_CODE' && w.messageVi.includes('LOC_99')));

  // Base64 image data URL is hard-blocked
  const base64Payload = generateAgentJsonTemplate('packaging');
  (base64Payload.platform as Record<string, unknown>).rationale = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
  const resBase64 = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(base64Payload),
    agentId: 'packaging'
  });
  assert.equal(resBase64.ok, false);
  assert.ok(resBase64.errors.some((e) => e.code === 'PAYLOAD_TOO_LARGE'));

  // Oversized payload > 800KB is hard-blocked
  const hugePayload = generateAgentJsonTemplate('packaging');
  (hugePayload.platform as Record<string, unknown>).rationale = 'a'.repeat(IMPORT_PAYLOAD_LIMITS.HARD_BLOCK_BYTES + 2048);
  const resHuge = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(hugePayload),
    agentId: 'packaging'
  });
  assert.equal(resHuge.ok, false);
  assert.ok(resHuge.errors.some((e) => e.code === 'PAYLOAD_TOO_LARGE'));

  // Active run guards
  const blockedGuard = evaluateActiveRunImportGuard({
    agentId: 'script',
    itemId: 'item_1',
    runningAgents: { 'item_1:script': true }
  });
  assert.equal(blockedGuard.blocked, true);

  const relatedGuard = evaluateActiveRunImportGuard({
    agentId: 'script',
    itemId: 'item_1',
    runningAgents: { 'item_1:image_gen': true }
  });
  assert.equal(relatedGuard.blocked, false);
  assert.equal(relatedGuard.requiresConfirmation, true);

  // Planner safety default
  const plannerRisky = resolveDefaultApproveImmediately({
    agentId: 'planner',
    channelItemsCount: 15,
    hasExistingItemOutputsOrMedia: true
  });
  assert.equal(plannerRisky.defaultApproveImmediately, false);
  assert.equal(plannerRisky.isPlannerOverwriteRisk, true);
  assert.match(plannerRisky.plannerWarningVi || '', /clearItemsMediaAssetsForReplan/);

  const plannerEmptyChannel = resolveDefaultApproveImmediately({
    agentId: 'planner',
    channelItemsCount: 0,
    hasExistingItemOutputsOrMedia: false
  });
  assert.equal(plannerEmptyChannel.defaultApproveImmediately, true);

  const scriptDefault = resolveDefaultApproveImmediately({
    agentId: 'script',
    channelItemsCount: 30,
    hasExistingItemOutputsOrMedia: true
  });
  assert.equal(scriptDefault.defaultApproveImmediately, true);
});

test('P2.8 — Bypass upstream safety: basedOn/inputHash/contextSent are valid and imported output is NEVER false-staled right after save', () => {
  // Channel has NO approved research or strategy yet; user imports script directly!
  const parsed = parseAndValidateImportedAgentJson({
    rawText: generateAgentJsonTemplateString('script'),
    agentId: 'script',
    itemId: 'item_1',
    allChannelOutputs: []
  });
  assert.equal(parsed.ok, true);
  assert.ok(parsed.warnings.some((w) => w.code === 'UNAPPROVED_UPSTREAM'));

  const meta = buildManualImportOutputMetadata({
    agentId: 'script',
    itemId: 'item_1',
    allChannelOutputs: [],
    normalizedResult: parsed.normalizedPayload!,
    sourceMethod: 'paste',
    summaryVi: parsed.preview!.summaryVi
  });

  assert.deepEqual(meta.basedOn, {}, 'Unapproved upstreams must be omitted from basedOn (no null/0)');
  assert.match(meta.inputHash, /^manual_import:script:[0-9a-f]{16}$/);
  assert.ok(meta.inputHash.length <= 128);
  assert.equal(meta.contextSent, '');
  assert.ok(meta.notes.startsWith('[Import JSON]'));

  const importedOutput = makeOutput({
    id: 'out_script_v1',
    agentId: 'script',
    itemId: 'item_1',
    version: meta.nextVersion,
    status: 'approved',
    notes: meta.notes,
    contextSent: meta.contextSent,
    inputHash: meta.inputHash,
    basedOn: meta.basedOn,
    result: attachManualImportMetaToResult(parsed.normalizedPayload!, meta.importMeta),
    createdAt: '2026-12-10T10:00:00.000Z',
    approvedAt: '2026-12-10T10:00:00.000Z'
  });

  const effectiveStatus = computeEffectiveOutputStatus({
    output: importedOutput,
    channelPlatformId: 'tiktok',
    allChannelOutputs: [importedOutput]
  });
  assert.equal(effectiveStatus, 'approved', 'Newly imported output must stay approved (no immediate stale)');

  const syncState = computeAgentUpstreamSyncState({
    output: importedOutput,
    channel: makeTestChannel('tiktok'),
    channelOutputs: [importedOutput],
    itemId: 'item_1'
  });
  assert.equal(syncState.needsSync, false);

  // If user LATER approves strategy v1 after this import, syncState properly flags needsSync=true!
  const laterStrategy = makeOutput({
    id: 'out_strat_v1',
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'approved',
    createdAt: '2026-12-10T11:00:00.000Z',
    approvedAt: '2026-12-10T11:00:00.000Z'
  });
  const syncAfterUpstreamAdded = computeAgentUpstreamSyncState({
    output: importedOutput,
    channel: makeTestChannel('tiktok'),
    channelOutputs: [laterStrategy, importedOutput],
    itemId: 'item_1'
  });
  assert.equal(syncAfterUpstreamAdded.needsSync, true);
});

test('P2.9 — Downstream stale triggers (Script import alerts 6a/6b/Phonic) + backward compatibility & revision snapshot stripping', () => {
  const scriptV1 = makeOutput({
    id: 'out_script_v1',
    agentId: 'script',
    itemId: 'item_1',
    version: 1,
    status: 'draft',
    createdAt: '2026-12-01T10:00:00.000Z',
    approvedAt: '2026-12-01T10:01:00.000Z'
  });

  const imageGenV1 = makeOutput({
    id: 'out_6a_v1',
    agentId: 'image_gen',
    itemId: 'item_1',
    version: 1,
    status: 'approved',
    basedOn: { script: 1 },
    createdAt: '2026-12-01T10:10:00.000Z',
    approvedAt: '2026-12-01T10:11:00.000Z'
  });

  const videoGenV1 = makeOutput({
    id: 'out_6b_v1',
    agentId: 'video_gen',
    itemId: 'item_1',
    version: 1,
    status: 'approved',
    basedOn: { script: 1, image_gen: 1 },
    createdAt: '2026-12-01T10:15:00.000Z',
    approvedAt: '2026-12-01T10:16:00.000Z'
  });

  const parsedScriptV2 = parseAndValidateImportedAgentJson({
    rawText: generateAgentJsonTemplateString('script'),
    agentId: 'script',
    itemId: 'item_1',
    existingOutput: scriptV1,
    allChannelOutputs: [scriptV1, imageGenV1, videoGenV1]
  });
  assert.equal(parsedScriptV2.ok, true);

  const meta = buildManualImportOutputMetadata({
    agentId: 'script',
    itemId: 'item_1',
    allChannelOutputs: [scriptV1, imageGenV1, videoGenV1],
    normalizedResult: parsedScriptV2.normalizedPayload!,
    sourceMethod: 'file_upload',
    fileName: 'script_day1.json',
    summaryVi: parsedScriptV2.preview!.summaryVi
  });

  const scriptV2Imported = makeOutput({
    id: 'out_script_v2',
    agentId: 'script',
    itemId: 'item_1',
    version: 2,
    status: 'approved',
    notes: meta.notes,
    inputHash: meta.inputHash,
    basedOn: meta.basedOn,
    result: attachManualImportMetaToResult(parsedScriptV2.normalizedPayload!, meta.importMeta),
    createdAt: '2026-12-02T10:00:00.000Z',
    approvedAt: '2026-12-02T10:00:00.000Z'
  });

  // 1. Metadata extraction works on imported output and returns null on legacy output
  const extracted = extractAgentManualImportMeta(scriptV2Imported);
  assert.equal(extracted?.importedManualJson, true);
  assert.equal(extracted?.fileName, 'script_day1.json');
  assert.equal(extractAgentManualImportMeta(imageGenV1), null);

  // 2. Downstream 6a and 6b detect script v2 imported and report Import JSON origin clearly
  const allOutputs = [scriptV1, scriptV2Imported, imageGenV1, videoGenV1];
  const sync6a = computeAgentUpstreamSyncState({
    output: imageGenV1,
    channel: makeTestChannel('tiktok'),
    channelOutputs: allOutputs,
    itemId: 'item_1'
  });
  assert.equal(sync6a.needsSync, true);
  assert.equal(sync6a.isManualJsonImport, true);
  assert.match(sync6a.headlineVi, /Import JSON lên v2/);

  const sync6b = computeAgentUpstreamSyncState({
    output: videoGenV1,
    channel: makeTestChannel('tiktok'),
    channelOutputs: allOutputs,
    itemId: 'item_1'
  });
  assert.equal(sync6b.needsSync, true);

  const scriptSyncStatus = computeItemScriptSyncStatus({
    item: {
      id: 'item_1',
      channelId: 'ch_test',
      topic: 'Tập 1 kiểm thử Import JSON',
      status: 'in_progress'
    },
    outputs: allOutputs
  });
  assert.equal(scriptSyncStatus.needsSync, true);
  assert.ok(scriptSyncStatus.outdatedSteps.includes('image_gen'));
  assert.ok(scriptSyncStatus.outdatedSteps.includes('video_gen'));

  // 3. Revision snapshot for future LLM re-run strips `manual_import_meta`
  const revCtx = buildRevisionContextPayload({
    notes: 'Rút gọn câu thoại cảnh 1',
    previousOutput: scriptV2Imported
  });
  assert.ok(revCtx.previousVersionSnapshot?.core);
  assert.equal(
    'manual_import_meta' in (revCtx.previousVersionSnapshot?.core || {}),
    false,
    'manual_import_meta must be stripped from previous_version_snapshot'
  );
});

test('P3.1 — Atomic approval pruning keeps approved output + newest 5 drafts and prunes older drafts on repeated JSON imports', () => {
  const outputs = [
    // 7 older drafts (v1..v7) + 1 newly approved (v8) for research on ch_test
    ...Array.from({ length: 7 }, (_, idx) => ({
      id: `out_v${idx + 1}`,
      channelId: 'ch_test',
      agentId: 'research' as AgentId,
      itemId: null,
      version: idx + 1,
      status: 'draft' as const,
      createdAt: `2026-06-0${idx + 1}T00:00:00.000Z`
    })),
    {
      id: 'out_v8_approved',
      channelId: 'ch_test',
      agentId: 'research' as AgentId,
      itemId: null,
      version: 8,
      status: 'approved' as const,
      createdAt: '2026-06-08T00:00:00.000Z'
    },
    // Unrelated outputs (different agent / different item / different channel) must never be pruned
    {
      id: 'out_strategy_v1',
      channelId: 'ch_test',
      agentId: 'strategy' as AgentId,
      itemId: null,
      version: 1,
      status: 'draft' as const,
      createdAt: '2026-06-01T00:00:00.000Z'
    },
    {
      id: 'out_other_channel_v1',
      channelId: 'ch_other',
      agentId: 'research' as AgentId,
      itemId: null,
      version: 1,
      status: 'draft' as const,
      createdAt: '2026-06-01T00:00:00.000Z'
    }
  ];

  const prunedIds = selectExcessUnapprovedOutputIds({
    outputs,
    channelId: 'ch_test',
    agentId: 'research',
    itemId: null,
    keepApprovedId: 'out_v8_approved',
    maxUnapproved: 5
  });

  // v7, v6, v5, v4, v3 kept; v2 and v1 pruned
  assert.deepEqual(prunedIds, ['out_v2', 'out_v1']);
  assert.equal(prunedIds.includes('out_v8_approved'), false);
  assert.equal(prunedIds.includes('out_strategy_v1'), false);
  assert.equal(prunedIds.includes('out_other_channel_v1'), false);
});

test('Shared 0-token Auto-Patch + Production Quality Linter runs inside Import JSON for 6b without blocking apply', () => {
  const raw6b = JSON.stringify({
    core: {
      pacing_plan: 'Nhịp 5 giây',
      audio_direction: 'Giọng tự nhiên'
    },
    platform: {
      voiceover: {
        voice_preset: 'Kore',
        speaking_style_prompt: 'Giọng tự nhiên, rõ chữ',
        clean_text_vi: 'Sai lệch trước khi auto-patch',
        estimated_duration_sec: 50
      },
      background_music: {
        lyria_prompt_en: 'soft acoustic piano ambient underscore, no vocals',
        bpm: 88,
        mood: 'ấm áp',
        ducking_gain: 0.18
      },
      scene_clips: [
        {
          scene: 1,
          shot_code: '1A',
          location_id: 'LOC_01',
          characters_present: ['CHAR_01'],
          duration_sec: 5,
          camera_movement: 'Static locked camera',
          motion_prompt_en:
            'Hold exact Start Frame framing. CHAR_01 wipes face while speaking emotionally.',
          speech_mode: 'on_camera_lipsync',
          speaker_code: 'CHAR_01',
          delivery_tone_en: 'emotional',
          spoken_line_vi: 'Em nói thật đấy.',
          on_screen_caption_vi: 'none'
        }
      ],
      assembly_notes: 'Ghép 1A.'
    }
  });

  const parsed = parseAndValidateImportedAgentJson({
    rawText: raw6b,
    agentId: 'video_gen',
    itemId: 'item_1',
    allChannelOutputs: []
  });

  assert.equal(parsed.ok, true);
  assert.ok(parsed.normalizedPayload);
  const vo = parsed.normalizedPayload.platform.voiceover as Record<string, unknown>;
  const clips = parsed.normalizedPayload.platform.scene_clips as Array<Record<string, unknown>>;

  // 0-token Auto-Patch applied automatically
  assert.equal(vo.clean_text_vi, 'Em nói thật đấy.');
  assert.equal(vo.estimated_duration_sec, 5);
  assert.equal(clips[0].motion_prompt_en, 'CHAR_01 wipes face while speaking emotionally.');
  assert.equal(clips[0].on_screen_caption_vi, '');
  assert.ok(parsed.autoFilledDefaults.some((s) => /clean_text_vi/i.test(s)));

  // Linter surfaces LIPSYNC_OCCLUSION as non-blocking QUALITY_AUDIT_ERROR warning
  assert.ok(
    parsed.warnings.some(
      (w) => w.code === 'QUALITY_AUDIT_ERROR' && /on_camera_lipsync|che miệng/i.test(w.messageVi)
    )
  );
});


