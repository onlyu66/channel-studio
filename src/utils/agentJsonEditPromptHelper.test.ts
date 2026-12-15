import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_STEP_LABELS_VI,
  MAX_AGENT_CONTEXT_LINES,
  PRODUCTION_STYLE_AGENT_IDS,
  buildAgentOutputAiEditPrompt,
  buildChannelContextForAiEdit,
  buildCompactAgentContextLines,
  detectPrimaryArrayPreservationConstraint,
  extractUpstreamRefsFromImageGen,
  extractUpstreamRefsFromVideoGen,
  formatChannelResourcesSummary,
  formatEffectiveDurationGuardrail,
  formatLintIssuesForAiEditPrompt,
  formatStyleLockSummary,
  resolveAdapterModeForPrompt,
  sanitizeAgentResultForAiEdit
} from './agentJsonEditPromptHelper';
import { CONTENT_GENRE_PRESETS } from '../config/contentGenres.config';
import { resolveEffectiveVideoDurationPolicy } from '../config/durationPresets';
import type { AgentId } from '../types/domain';
import type { ProductionLintIssue } from './productionJsonQualityLinter';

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

function extractJsonBlock(prompt: string): Record<string, unknown> {
  const matches = [...prompt.matchAll(/```json\n([\s\S]*?)\n```/g)];
  assert.equal(matches.length, 1, 'Prompt must contain exactly one ```json ... ``` block');
  return JSON.parse(matches[0][1]) as Record<string, unknown>;
}

function makeSampleAgentResult(agentId: AgentId) {
  return {
    core: {
      summary: `sample_${agentId}`,
      ...(agentId === 'adapter' ? { mode: 'MIGRATE' } : {})
    },
    platform: {
      ...(agentId === 'adapter'
        ? { handoff_package: { note: 'ok' }, plan30: [{ day: 1, topic: 'Demo' }] }
        : { sample_key: 'ok' })
    },
    assumptions: ['Giả định mẫu'],
    verify_next: ['Kiểm chứng mẫu'],
    sources: []
  };
}

test('covers all 13 AgentIds with FULL JSON rules, parseable JSON block, and user edit placeholder', () => {
  for (const agentId of ALL_13_AGENTS) {
    const sample = makeSampleAgentResult(agentId);
    const prompt = buildAgentOutputAiEditPrompt({
      agentId,
      currentResult: sample,
      channelContext: {
        name: 'Góc Kể Chuyện Đêm',
        platformName: 'TikTok',
        niche: 'Phim ngắn tâm lý gia đình',
        contentGenre: 'short_film_drama',
        tone: 'Chân thực, kịch tính'
      },
      ...(agentId === 'adapter'
        ? { adapterMode: 'MIGRATE' as const, targetPlatformName: 'YouTube Shorts' }
        : {})
    });

    assert.ok(prompt.includes(AGENT_STEP_LABELS_VI[agentId]), `Missing step label for ${agentId}`);
    assert.ok(prompt.includes(`\`${agentId}\``), `Missing agentId tag for ${agentId}`);
    assert.ok(prompt.includes('FULL JSON'), `Missing FULL JSON rule for ${agentId}`);
    assert.ok(
      prompt.includes('`core`, `platform`, `assumptions`, `verify_next`, `sources`'),
      `Missing 5 root keys rule for ${agentId}`
    );
    assert.ok(
      prompt.trimEnd().endsWith('Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'),
      `Missing final edit prompt placeholder for ${agentId}`
    );

    const parsed = extractJsonBlock(prompt);
    assert.deepEqual(parsed, sample, `Embedded JSON mismatch for ${agentId}`);
  }
});

test('strips internal metadata keys without mutating original currentResult', () => {
  const original = {
    _uiSelectedShot: 2,
    core: {
      script_mode: 'dialogue_screenplay',
      quality_audit_meta: {
        autoRepairedByAi: true,
        repairPassesUsed: 1,
        remainingErrorCount: 0
      },
      manual_import_meta: { importedAt: '2026-01-01', source: 'json' },
      manual_edit_meta: { editedBy: 'user' },
      _uiDraftTag: 'temp'
    },
    platform: {
      script: { hook: 'A', problem: 'B', main: 'C', climax: 'D', cta: 'E' }
    },
    assumptions: [],
    verify_next: [],
    sources: []
  };
  const snapshotBefore = JSON.stringify(original);

  const sanitized = sanitizeAgentResultForAiEdit(original) as Record<string, unknown>;
  assert.equal(JSON.stringify(original), snapshotBefore, 'Original object must not be mutated');

  assert.equal('_uiSelectedShot' in sanitized, false);
  const core = sanitized.core as Record<string, unknown>;
  assert.equal('quality_audit_meta' in core, false);
  assert.equal('manual_import_meta' in core, false);
  assert.equal('manual_edit_meta' in core, false);
  assert.equal('_uiDraftTag' in core, false);
  assert.equal(core.script_mode, 'dialogue_screenplay');

  const prompt = buildAgentOutputAiEditPrompt({
    agentId: 'script',
    currentResult: original
  });
  const embedded = extractJsonBlock(prompt);
  const embeddedCore = embedded.core as Record<string, unknown>;
  assert.equal('quality_audit_meta' in embeddedCore, false);
  assert.equal('manual_import_meta' in embeddedCore, false);
  assert.equal('manual_edit_meta' in embeddedCore, false);
});

test('formats Linter issues with ERROR before WARNING using - [SEVERITY] [CODE] (path): <message>', () => {
  const issues: ProductionLintIssue[] = [
    {
      severity: 'WARNING',
      code: 'DURATION_TARGET_DRIFT',
      step: 'video_gen',
      path: 'platform.scene_clips',
      messageVi: 'Tổng thời lượng 40s thấp hơn khoảng mục tiêu 45–75s.',
      fixInstructionEn: 'Adjust clip durations to stay within 45-75s.'
    },
    {
      severity: 'ERROR',
      code: 'LIPSYNC_OCCLUSION',
      step: 'video_gen',
      shotCode: 'S02_01',
      path: 'platform.scene_clips[2]',
      messageVi: 'Nhân vật che miệng khi đang nói thoại on_camera_lipsync.',
      fixInstructionEn: 'Keep mouth unobstructed during on_camera_lipsync.'
    }
  ];

  const prompt = buildAgentOutputAiEditPrompt({
    agentId: 'video_gen',
    currentResult: makeSampleAgentResult('video_gen'),
    lintIssues: issues
  });

  const errorLine =
    '- [ERROR] [LIPSYNC_OCCLUSION] (platform.scene_clips[2]): Nhân vật che miệng khi đang nói thoại on_camera_lipsync.';
  const warnLine =
    '- [WARNING] [DURATION_TARGET_DRIFT] (platform.scene_clips): Tổng thời lượng 40s thấp hơn khoảng mục tiêu 45–75s.';

  const errorIdx = prompt.indexOf(errorLine);
  const warnIdx = prompt.indexOf(warnLine);
  assert.ok(errorIdx > -1, 'Prompt must contain formatted ERROR line with [SEVERITY] [CODE] (path)');
  assert.ok(warnIdx > -1, 'Prompt must contain formatted WARNING line with [SEVERITY] [CODE] (path)');
  assert.ok(errorIdx < warnIdx, 'ERROR issues must appear before WARNING issues');

  // Empty lintIssues must omit the Linter section completely
  const cleanPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'image_gen',
    currentResult: makeSampleAgentResult('image_gen'),
    lintIssues: []
  });
  assert.equal(cleanPrompt.includes('CÁC LỖI / CẢNH BÁO KIỂM ĐỊNH'), false);

  // Overflow cap test (>12 issues)
  const manyIssues: ProductionLintIssue[] = Array.from({ length: 15 }, (_, idx) => ({
    severity: idx % 2 === 0 ? 'WARNING' : 'ERROR',
    code: 'DURATION_TARGET_DRIFT',
    step: 'video_gen',
    path: `platform.scene_clips[${idx}]`,
    messageVi: `Issue #${idx}`,
    fixInstructionEn: `Fix #${idx}`
  }));
  const formattedMany = formatLintIssuesForAiEditPrompt(manyIssues, 12);
  assert.ok(formattedMany && formattedMany.includes('... và 3 cảnh báo khác.'));
});

test('uses real CONTENT_GENRE_PRESETS labels and EffectiveVideoDurationPolicy metrics conditionally', () => {
  const autoPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'auto' });
  const standardPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'standard_45_75' });
  const seriesPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'series_2_3m' });
  const customLongPolicy = resolveEffectiveVideoDurationPolicy({
    channelPreset: 'custom',
    channelCustomSec: 150
  });

  // 1. Genre uses real preset label & id from CONTENT_GENRE_PRESETS
  const dramaPreset = CONTENT_GENRE_PRESETS.short_film_drama;
  const promptWithGenre = buildAgentOutputAiEditPrompt({
    agentId: 'script',
    currentResult: makeSampleAgentResult('script'),
    channelContext: {
      name: 'Kênh Kịch Ngắn',
      platformName: 'TikTok',
      contentGenre: 'short_film_drama'
    },
    targetDurationPolicy: standardPolicy,
    isNonVideoFormat: false
  });
  assert.ok(
    promptWithGenre.includes(`${dramaPreset.shortLabelVi} (short_film_drama)`),
    'Must use real CONTENT_GENRE_PRESETS shortLabelVi and enum id'
  );

  // 2. Explicit standard_45_75 prints minSec–maxSec, shot range, and Vietnamese word range
  assert.ok(promptWithGenre.includes('45–75 giây'));
  assert.ok(promptWithGenre.includes('gợi ý 8–12 shot'));
  assert.ok(promptWithGenre.includes('100–200 từ tiếng Việt'));
  assert.equal(promptWithGenre.includes('khuyến nghị tách thành 2–3 phần ngắn'), false);

  // 3. 'auto' preset omits duration constraint completely
  assert.equal(formatEffectiveDurationGuardrail(autoPolicy, false), null);
  const autoPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'video_gen',
    currentResult: makeSampleAgentResult('video_gen'),
    targetDurationPolicy: autoPolicy,
    isNonVideoFormat: false
  });
  assert.equal(autoPrompt.includes('Thời lượng mục tiêu hiệu lực'), false);

  // 4. Non-video format omits duration constraint even when preset is explicit
  assert.equal(formatEffectiveDurationGuardrail(standardPolicy, true), null);
  const nonVideoPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'script',
    currentResult: makeSampleAgentResult('script'),
    targetDurationPolicy: standardPolicy,
    isNonVideoFormat: true
  });
  assert.equal(nonVideoPrompt.includes('Thời lượng mục tiêu hiệu lực'), false);

  // 5. Non-duration steps (research, packaging, post_publisher) omit duration constraint
  for (const agentId of ['research', 'packaging', 'post_publisher'] as const) {
    const p = buildAgentOutputAiEditPrompt({
      agentId,
      currentResult: makeSampleAgentResult(agentId),
      targetDurationPolicy: standardPolicy,
      isNonVideoFormat: false
    });
    assert.equal(
      p.includes('Thời lượng mục tiêu hiệu lực'),
      false,
      `${agentId} should not include video duration policy`
    );
  }

  // 6. Multi-part presets (series_2_3m & custom >= 120s) include multi-part CHAR_xx/LOC_xx split note
  for (const multiPolicy of [seriesPolicy, customLongPolicy]) {
    const p = buildAgentOutputAiEditPrompt({
      agentId: 'video_gen',
      currentResult: makeSampleAgentResult('video_gen'),
      targetDurationPolicy: multiPolicy,
      isNonVideoFormat: false
    });
    assert.ok(p.includes('khuyến nghị tách thành 2–3 phần ngắn nối tiếp dùng chung CHAR_xx/LOC_xx'));
    assert.ok(p.includes(`${multiPolicy.minSec}–${multiPolicy.maxSec} giây`));
    assert.ok(
      p.includes(`gợi ý ${multiPolicy.recommendedShotsMin}–${multiPolicy.recommendedShotsMax} shot`)
    );
    assert.ok(
      p.includes(`${multiPolicy.dialogueWordsMin}–${multiPolicy.dialogueWordsMax} từ tiếng Việt`)
    );
  }
});

test('adapter locks REPURPOSE vs MIGRATE branch accurately (explicit and inferred)', () => {
  const repurposeResult = {
    core: { mode: 'REPURPOSE' },
    platform: { adapted_content: { title: 'Short caption' } },
    assumptions: [],
    verify_next: [],
    sources: []
  };
  const migrateResult = {
    core: { mode: 'MIGRATE' },
    platform: { handoff_package: { strategy: 'x' }, plan30: [{ day: 1, topic: 'A' }] },
    assumptions: [],
    verify_next: [],
    sources: []
  };

  assert.equal(resolveAdapterModeForPrompt(undefined, repurposeResult), 'REPURPOSE');
  assert.equal(resolveAdapterModeForPrompt(undefined, migrateResult), 'MIGRATE');

  const repurposePrompt = buildAgentOutputAiEditPrompt({
    agentId: 'adapter',
    currentResult: repurposeResult,
    channelContext: { name: 'Kênh A', platformName: 'TikTok' },
    targetPlatformName: 'Facebook Reels',
    adapterMode: 'REPURPOSE'
  });
  assert.ok(repurposePrompt.includes('Chế độ: REPURPOSE'));
  assert.ok(repurposePrompt.includes('TikTok → Facebook Reels'));
  assert.ok(repurposePrompt.includes('platform.adapted_content'));
  assert.ok(repurposePrompt.includes('KHÔNG chuyển sang cấu trúc `MIGRATE`'));

  const migratePrompt = buildAgentOutputAiEditPrompt({
    agentId: 'adapter',
    currentResult: migrateResult,
    channelContext: { name: 'Kênh A', platformName: 'TikTok' },
    targetPlatformName: 'YouTube',
    adapterMode: 'MIGRATE'
  });
  assert.ok(migratePrompt.includes('Chế độ: MIGRATE'));
  assert.ok(migratePrompt.includes('platform.handoff_package'));
  assert.ok(migratePrompt.includes('platform.plan30[]'));
  assert.ok(migratePrompt.includes('KHÔNG chuyển sang cấu trúc `REPURPOSE`'));
});

test('compact context normalizes multiline fields to single lines, caps length, never exceeds 12 lines, and never embeds contextXml', () => {
  const standardPolicy = resolveEffectiveVideoDurationPolicy({ channelPreset: 'standard_45_75' });
  const multilineNotes =
    'Dòng 1: Không quay cảnh đông người.\nDòng 2: Luôn giữ tông ánh sáng ấm.\n' + 'X'.repeat(400);
  const longAudience = 'Khán giả\nđộ tuổi 25-40\n' + 'Y'.repeat(220);

  const lines = buildCompactAgentContextLines({
    agentId: 'video_gen',
    currentResult: makeSampleAgentResult('video_gen'),
    channelContext: {
      name: 'Kênh Rất Dài',
      platformName: 'TikTok',
      niche: 'Ngách mẫu',
      audience: longAudience,
      contentGenre: 'short_film_drama',
      contentGenreNotes: multilineNotes,
      tone: 'Hồi hộp',
      resourcesSummary: 'Công cụ: iPhone 15 + AI Video\n| Lộ mặt: Không',
      styleLockSummary: 'Điện ảnh ấm 35mm\n| Photorealistic warm tungsten'
    },
    itemContext: {
      title: 'Tập 1',
      formatId: 'short_video',
      goal: 'giữ chân',
      contentGenre: 'short_film_drama'
    },
    upstreamRefs: {
      characterCodes: ['CHAR_01', 'CHAR_02'],
      locationIds: ['LOC_01'],
      shotCodes: ['S01_01', 'S01_02']
    },
    targetDurationPolicy: standardPolicy,
    isNonVideoFormat: false
  });

  assert.ok(
    lines.length > 0 && lines.length <= MAX_AGENT_CONTEXT_LINES,
    `Expected <= ${MAX_AGENT_CONTEXT_LINES} context lines, got ${lines.length}`
  );
  for (const line of lines) {
    assert.equal(line.includes('\n'), false, 'Each context bullet must be single-line');
  }
  const audienceLine = lines.find((l) => l.startsWith('- Khán giả mục tiêu: ')) || '';
  assert.ok(audienceLine.length - '- Khán giả mục tiêu: '.length <= 180);

  const notesLine = lines.find((l) => l.startsWith('- Quy tắc thể loại & sản xuất của kênh: ')) || '';
  assert.ok(notesLine.length - '- Quy tắc thể loại & sản xuất của kênh: '.length <= 350);

  const joined = lines.join('\n');
  assert.equal(joined.includes('<context'), false);
  assert.equal(joined.includes('contextXml'), false);
});

test('styleLockSummary appears ONLY on production steps when enabled, and buildChannelContextForAiEdit formats resources + styleLock dynamically', () => {
  const disabledLock = formatStyleLockSummary({
    enabled: false,
    styleNameVi: 'Đang tắt',
    visualStyleEn: 'Should not appear'
  });
  assert.equal(disabledLock, undefined);

  const enabledLock = formatStyleLockSummary({
    enabled: true,
    styleNameVi: 'Điện ảnh 35mm',
    visualStyleEn: 'Photorealistic warm natural light',
    cameraLensEn: '35mm prime lens',
    lightingColorGradeEn: 'Warm tungsten 3200K'
  });
  assert.ok(enabledLock && enabledLock.includes('Điện ảnh 35mm') && enabledLock.length <= 250);

  const resSummary = formatChannelResourcesSummary({
    tools: 'CapCut + Google Flow',
    showFace: false
  });
  assert.equal(resSummary, 'Công cụ: CapCut + Google Flow | Lộ mặt: Không');

  const ctx = buildChannelContextForAiEdit(
    {
      name: 'Kênh Tổng Quát',
      profile: {
        niche: 'Kiến thức đời sống',
        audience: 'Người trẻ 22-35 tuổi',
        tone: 'Gần gũi',
        contentLanguage: 'Tiếng Việt',
        contentGenre: 'tips_howto',
        contentGenreNotes: 'Đi thẳng vào ví dụ thực tế.',
        goals90d: '30 bài đều đặn',
        monetization: 'Affiliate',
        competitors: [],
        resources: { hoursPerWeek: 10, adBudget: '0', tools: 'Điện thoại', showFace: true },
        scaleConditions: { minWeeks: 8, minWinningFormats: 2, maxHoursPerContent: 3, signals: [] },
        styleLock: {
          enabled: true,
          styleNameVi: 'Tối giản sáng tự nhiên',
          visualStyleEn: 'Clean bright minimalist studio look',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }
      }
    },
    { name: 'YouTube Shorts' }
  );

  assert.ok(ctx.resourcesSummary?.includes('Lộ mặt: Có'));
  assert.ok(ctx.styleLockSummary?.includes('Tối giản sáng tự nhiên'));

  for (const agentId of ALL_13_AGENTS) {
    const prompt = buildAgentOutputAiEditPrompt({
      agentId,
      currentResult: makeSampleAgentResult(agentId),
      channelContext: ctx
    });
    const hasStyleLine = prompt.includes('Khóa phong cách (Master Style Lock):');
    if (PRODUCTION_STYLE_AGENT_IDS.has(agentId)) {
      assert.equal(hasStyleLine, true, `${agentId} MUST include Master Style Lock context`);
    } else {
      assert.equal(hasStyleLine, false, `${agentId} must NOT include Master Style Lock context`);
    }
  }
});

test('upstreamRefs extracts valid codes for video_gen (6a->6b) and video_edit (6b->6c) and skips cleanly when absent', () => {
  const imageGenResult = {
    core: {
      cast_sheet: [
        { character_code: 'CHAR_01', name_vi: 'An' },
        { character_code: 'CHAR_02', name_vi: 'Bình' },
        { character_code: 'CHAR_01', name_vi: 'An trùng' }
      ],
      scene_bible: [{ location_id: 'LOC_01' }, { location_id: 'LOC_02' }]
    },
    platform: {
      scene_images: [{ shot_code: 'S01_01' }, { shot_code: 'S01_02' }]
    }
  };
  const refsFrom6a = extractUpstreamRefsFromImageGen(imageGenResult);
  assert.deepEqual(refsFrom6a, {
    characterCodes: ['CHAR_01', 'CHAR_02'],
    locationIds: ['LOC_01', 'LOC_02'],
    shotCodes: ['S01_01', 'S01_02']
  });

  const videoGenPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'video_gen',
    currentResult: makeSampleAgentResult('video_gen'),
    upstreamRefs: refsFrom6a
  });
  assert.ok(
    videoGenPrompt.includes(
      'Nhân vật [CHAR_01, CHAR_02] | Bối cảnh [LOC_01, LOC_02] | Shot [S01_01, S01_02]'
    )
  );

  // Silent skip when upstream is missing
  assert.equal(extractUpstreamRefsFromImageGen(null), undefined);
  const videoGenNoUpstream = buildAgentOutputAiEditPrompt({
    agentId: 'video_gen',
    currentResult: makeSampleAgentResult('video_gen')
  });
  assert.equal(videoGenNoUpstream.includes('Mã tham chiếu hợp lệ từ Bước 6a'), false);

  // 6b -> 6c
  const videoGenResult = {
    platform: {
      scene_clips: [{ shot_code: 'S01_01' }, { shot_code: 'S01_02' }, { shot_code: 'S02_01' }]
    }
  };
  const refsFrom6b = extractUpstreamRefsFromVideoGen(videoGenResult);
  assert.deepEqual(refsFrom6b, { shotCodes: ['S01_01', 'S01_02', 'S02_01'] });

  const videoEditPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'video_edit',
    currentResult: makeSampleAgentResult('video_edit'),
    upstreamRefs: refsFrom6b
  });
  assert.ok(
    videoEditPrompt.includes('Mã shot_code hợp lệ từ Bước 6b (khóa khớp 1:1): [S01_01, S01_02, S02_01]')
  );

  assert.equal(extractUpstreamRefsFromVideoGen({ platform: { scene_clips: [] } }), undefined);
});

test('primary array count constraint guards against truncation across all 8 array-bearing steps and skips empty arrays', () => {
  const cases: Array<{ agentId: AgentId; result: unknown; expectedPath: string; count: number; adapterMode?: 'REPURPOSE' | 'MIGRATE' }> = [
    { agentId: 'research', result: { core: { content_angles: [1, 2, 3] }, platform: {} }, expectedPath: 'core.content_angles', count: 3 },
    { agentId: 'planner', result: { core: {}, platform: { calendar: Array(30).fill({ day: 1 }) } }, expectedPath: 'platform.calendar', count: 30 },
    { agentId: 'script', result: { core: {}, platform: { dialogue_lines: [1, 2, 3, 4] } }, expectedPath: 'platform.dialogue_lines', count: 4 },
    { agentId: 'production', result: { core: {}, platform: { shot_list: [1, 2] } }, expectedPath: 'platform.shot_list', count: 2 },
    { agentId: 'image_gen', result: { core: {}, platform: { scene_images: [1, 2, 3, 4, 5] } }, expectedPath: 'platform.scene_images', count: 5 },
    { agentId: 'video_gen', result: { core: {}, platform: { scene_clips: [1, 2, 3, 4, 5] } }, expectedPath: 'platform.scene_clips', count: 5 },
    { agentId: 'video_edit', result: { core: {}, platform: { timeline_cuts: [1, 2, 3, 4, 5, 6] } }, expectedPath: 'platform.timeline_cuts', count: 6 },
    { agentId: 'adapter', adapterMode: 'MIGRATE', result: { core: { mode: 'MIGRATE' }, platform: { handoff_package: {}, plan30: Array(15).fill({}) } }, expectedPath: 'platform.plan30', count: 15 }
  ];

  for (const c of cases) {
    const constraint = detectPrimaryArrayPreservationConstraint(c.agentId, c.result, c.adapterMode);
    assert.ok(
      constraint && constraint.includes(`Giữ đủ toàn bộ ${c.count} phần tử hiện tại của \`${c.expectedPath}\``),
      `Expected count guard for ${c.agentId}`
    );
  }

  // Empty array or REPURPOSE adapter should omit constraint
  assert.equal(
    detectPrimaryArrayPreservationConstraint('planner', { core: {}, platform: { calendar: [] } }),
    null
  );
  assert.equal(
    detectPrimaryArrayPreservationConstraint(
      'adapter',
      { core: { mode: 'REPURPOSE' }, platform: { adapted_content: {}, plan30: [1] } },
      'REPURPOSE'
    ),
    null
  );
});

test('includes quality standards, JSON quote-safety rule, flexible summary below JSON, and empty-request guard', () => {
  const strategyPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'planner',
    currentResult: makeSampleAgentResult('planner')
  });
  assert.ok(strategyPrompt.includes('TIÊU CHUẨN CHẤT LƯỢNG NỘI DUNG ƯU TIÊN:'));
  assert.ok(strategyPrompt.includes('xung khắc với công cụ/ràng buộc sản xuất'));

  const scriptPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'script',
    currentResult: makeSampleAgentResult('script')
  });
  assert.ok(scriptPrompt.includes('~2.2–2.8 từ/giây'));
  assert.ok(scriptPrompt.includes("nháy đơn `'...'` hoặc escape `\\\"`"));
  assert.ok(scriptPrompt.includes('*bên dưới* khối JSON nếu tôi yêu cầu giải thích'));
  assert.ok(scriptPrompt.includes('vẫn để nguyên `[NHẬP YÊU CẦU TẠI ĐÂY]`'));
  assert.ok(scriptPrompt.trimEnd().endsWith('Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'));

  const qaPrompt = buildAgentOutputAiEditPrompt({
    agentId: 'qa',
    currentResult: makeSampleAgentResult('qa')
  });
  assert.ok(qaPrompt.includes('bằng chứng cụ thể từ dữ liệu hiện có'));
});
