import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditImagePrompt,
  autoFixImagePrompt,
  cleanReferenceLabelEn,
  compactPromptForAiHorde,
  extractVietnameseSegments,
  hasVietnameseText,
  stripVietnameseFromEnglishPrompt,
  summarizeBatchPromptAudit,
  translateCommonVietnameseBlocking
} from './imagePromptQuality';
import {
  buildCharacterBodyTurnaroundPromptEn,
  buildCharacterPortraitPromptEn,
  buildExternalRenderPromptForFrame,
  buildFullExternalRenderPack,
  buildShotContinuityPlan,
  resolveConcreteCharacterVisualSpec,
  resolveEffectiveSceneBible,
  resolveLocationForFrame
} from './characterContinuity';
import {
  buildCleanPrompt,
  sanitizeBasePrompt,
  SceneBibleEntry,
  TEXT_NEGATIVE_GUARD
} from './cleanFrameStoryboard';
import { ensureNoTextPromptSuffix } from './contextBuilder';
import { ChannelCharacter } from '../types/domain';

const SAMPLE_CHARS: ChannelCharacter[] = [
  {
    id: 'char_1',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    roleVi: 'Mẹ chồng',
    visualDnaVi: 'Phụ nữ Việt Nam 55 tuổi, tóc búi gọn sau gáy, ánh mắt sắc sảo',
    visualDnaEn:
      'Vietnamese woman in her mid-50s, neat low chignon bun with subtle silver strands, sharp expressive eyes, warm medium skin tone, average build',
    defaultOutfitEn: 'deep navy silk Vietnamese tunic blouse and dark straight-leg trousers with flat loafers',
    signaturePropsEn: 'thin gold reading glasses and small jade bangle',
    negativeTraitsEn: 'no dyed hair, no heavy makeup',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
  },
  {
    id: 'char_2',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_02',
    name: 'Con dâu',
    roleVi: 'Con dâu',
    visualDnaVi: 'Phụ nữ Việt Nam 28 tuổi, tóc đen dài buộc thấp, gương mặt dịu dàng',
    visualDnaEn:
      'Vietnamese woman in her late 20s, shoulder-length natural black hair tied in a low ponytail, gentle oval face, fair warm skin, slender build',
    defaultOutfitEn: 'soft cream linen button-down shirt, beige wide-leg trousers, simple low-heel flats',
    signaturePropsEn: 'minimalist leather watch',
    isLocked: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z'
  }
];

const SAMPLE_LOCATION: SceneBibleEntry = {
  id: 'LOC_01',
  nameVi: 'Phòng ăn gia đình',
  settingDnaEn:
    'Warm contemporary Vietnamese family dining room with polished teak table, ceramic bowls, and cream tiled wall',
  lightingTimeEn: 'Warm late-afternoon golden sunlight streaming through sheer white window curtains',
  keyPropsEn: 'wooden dining table, porcelain teapot, small paper ledger',
  colorPaletteEn: 'warm amber wood, soft cream, muted navy accents'
};

test('detects Vietnamese leakage, text-overlay trigger, duplicate guards, and camera conflict', () => {
  const messyPrompt = `
Establishing wide master shot and extreme close-up reaction of CHAR_01 (Mẹ chồng) arguing with CHAR_02 (Con dâu) in Phòng ăn gia đình, clean background space for text overlay, no text, no letters, no watermark, no typography.

Visual Style: Warm cinematic lighting with soft afternoon shadows.
Visual Style: Warm cinematic lighting with soft afternoon shadows.

Spatial Blocking: Mẹ chồng đứng bên trái nhìn sang phải theo trục 180 độ.

${TEXT_NEGATIVE_GUARD}
${TEXT_NEGATIVE_GUARD}
  `.trim();

  const report = auditImagePrompt(messyPrompt, {
    target: 'external_standard',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'closeup_reaction',
    isChildShot: true,
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  assert.equal(report.grade, 'fail');
  assert.ok(report.totalScore < 65, `Expected failing score < 65, got ${report.totalScore}`);
  assert.ok(report.metrics.vietnameseSegmentCount >= 4);
  assert.ok(report.issues.some((i) => i.id === 'vietnamese_leakage'));
  assert.ok(report.issues.some((i) => i.id === 'text_overlay_trigger'));
  assert.ok(report.issues.some((i) => i.id === 'duplicate_zero_text_guard'));
  assert.ok(report.issues.some((i) => i.id === 'camera_angle_conflict'));
});

test('autoFixImagePrompt fixes messy shot prompt for external_standard and lifts score >= 85', () => {
  const messyPrompt = `
Establishing wide master shot and extreme close-up of CHAR_01 (Mẹ chồng) checking a paper ledger while CHAR_02 (Con dâu) listens calmly, clean background space for text overlay, no text, no letters, no watermark, no typography.

Spatial Blocking: CHAR_01 đứng bên trái nhìn sang phải về phía CHAR_02 đứng bên phải theo trục 180 độ.

${TEXT_NEGATIVE_GUARD}
${TEXT_NEGATIVE_GUARD}
  `.trim();

  const fixed = autoFixImagePrompt(messyPrompt, {
    target: 'external_standard',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'closeup_reaction',
    isChildShot: true,
    spatialBlocking: 'CHAR_01 đứng bên trái nhìn sang phải về phía CHAR_02 đứng bên phải',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  assert.equal(fixed.changed, true);
  assert.equal(hasVietnameseText(fixed.fixedPrompt), false, `Vietnamese remained: ${fixed.fixedPrompt}`);
  assert.ok(!/text overlay/i.test(fixed.fixedPrompt));
  assert.ok(fixed.scoreDelta > 20, `Expected big score jump, got +${fixed.scoreDelta}`);
  assert.ok(
    fixed.reportAfter.totalScore >= 85,
    `Expected score >= 85 after auto-fix, got ${fixed.reportAfter.totalScore}: ${JSON.stringify(fixed.reportAfter.issues)}`
  );
  assert.ok(fixed.changesSummaryVi.length >= 2);
});

test('Midjourney audit detects positive-body "no text" trap and auto-fix moves negation cleanly to --no', () => {
  const badMj =
    'Medium two-shot of Vietnamese mother and daughter in dining room, warm sunlight, no text, no letters, no typography --ar 9:16';

  const before = auditImagePrompt(badMj, {
    target: 'external_midjourney',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  assert.ok(before.issues.some((i) => i.id === 'midjourney_positive_negation'));
  assert.ok(before.issues.some((i) => i.id === 'midjourney_missing_no_flag'));

  const fixed = autoFixImagePrompt(badMj, {
    target: 'external_midjourney',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  const [body, flags] = fixed.fixedPrompt.split('--ar');
  assert.ok(flags && flags.includes('--no text'), `Expected --no text flag in ${fixed.fixedPrompt}`);
  assert.ok(!/\bno text\b/i.test(body), `Positive body must not contain "no text": ${body}`);
  assert.equal(hasVietnameseText(fixed.fixedPrompt), false);
  assert.ok(
    fixed.reportAfter.totalScore >= 85,
    `Expected Midjourney score >= 85, got ${fixed.reportAfter.totalScore}: ${JSON.stringify(fixed.reportAfter.issues)}`
  );
});

test('AI Horde target detects >560 char overflow and compacts cleanly without mid-word truncation', () => {
  const bloatedPrompt = `
SCENE & ACTION (1A): Medium two-shot in a warm contemporary Vietnamese family dining room with polished teak table, porcelain teapot, and golden afternoon sunlight streaming through white sheer curtains. CHAR_01 checks the paper expense ledger while CHAR_02 calmly explains the monthly bank transfer statement on her smartphone.
CHARACTERS IN FRAME:
- CHAR_01: Vietnamese woman in her mid-50s, neat low chignon bun with subtle silver strands, sharp expressive eyes, warm medium skin tone, wearing deep navy silk Vietnamese tunic blouse and dark straight-leg trousers with flat loafers.
- CHAR_02: Vietnamese woman in her late 20s, shoulder-length natural black hair tied in a low ponytail, gentle oval face, fair warm skin, wearing soft cream linen button-down shirt and beige wide-leg trousers.
LOCKED ENVIRONMENT: Warm contemporary Vietnamese family dining room with polished teak table, ceramic bowls, cream tiled wall, warm late-afternoon sunlight.
${TEXT_NEGATIVE_GUARD}
  `.trim();

  const before = auditImagePrompt(bloatedPrompt, {
    target: 'in_app_horde',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  assert.ok(before.issues.some((i) => i.id === 'horde_char_overflow'));

  const fixed = autoFixImagePrompt(bloatedPrompt, {
    target: 'in_app_horde',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });

  assert.ok(fixed.fixedPrompt.length <= 560, `Expected <= 560 chars, got ${fixed.fixedPrompt.length}`);
  assert.equal(hasVietnameseText(fixed.fixedPrompt), false);
  assert.ok(fixed.reportAfter.totalScore >= 85, `Expected AI Horde score >= 85, got ${fixed.reportAfter.totalScore}`);

  const directCompact = compactPromptForAiHorde(bloatedPrompt, 560);
  assert.ok(directCompact.length <= 560);
  assert.ok(directCompact.endsWith('.'));
});

test('Portrait and Full-Body character sheet prompts pass audit cleanly with zero Vietnamese leakage', () => {
  const portraitPrompt = buildCharacterPortraitPromptEn(SAMPLE_CHARS[0], { format: 'standard' });
  const bodyPrompt = buildCharacterBodyTurnaroundPromptEn(SAMPLE_CHARS[0]);

  assert.equal(hasVietnameseText(portraitPrompt), false, `Portrait leaked VN: ${portraitPrompt}`);
  assert.equal(hasVietnameseText(bodyPrompt), false, `Body leaked VN: ${bodyPrompt}`);

  const portraitAudit = auditImagePrompt(portraitPrompt, {
    target: 'external_standard',
    kind: 'portrait',
    characters: [SAMPLE_CHARS[0]]
  });
  const bodyAudit = auditImagePrompt(bodyPrompt, {
    target: 'external_standard',
    kind: 'body',
    characters: [SAMPLE_CHARS[0]]
  });

  assert.ok(
    portraitAudit.totalScore >= 90,
    `Expected Portrait prompt >= 90, got ${portraitAudit.totalScore}: ${JSON.stringify(portraitAudit.issues)}`
  );
  assert.ok(
    bodyAudit.totalScore >= 90,
    `Expected Body prompt >= 90, got ${bodyAudit.totalScore}: ${JSON.stringify(bodyAudit.issues)}`
  );
});

test('Upstream cleanFrameStoryboard, characterContinuity, and contextBuilder stay Vietnamese-free and deduplicated', () => {
  const sanitized = sanitizeBasePrompt(
    'Medium shot of a woman cooking, clean background space for text overlay, no text, no letters, no watermark, no typography'
  );
  assert.equal(sanitized, 'Medium shot of a woman cooking');

  const builtClean = buildCleanPrompt(
    {
      visual_style_guide: 'Warm natural afternoon sunlight, 50mm cinematic lens',
      character_consistency_notes: 'Mẹ chồng 55 tuổi tóc búi gọn mặc áo bà ba xanh đậm'
    },
    'Medium shot of CHAR_01 inspecting a notebook at the wooden dining table, clean background space for text overlay, no text, no letters, no watermark, no typography'
  );
  assert.equal(hasVietnameseText(builtClean), false);
  assert.ok(!/space for text overlay/i.test(builtClean));

  // ensureNoTextPromptSuffix must not double-append or reintroduce "text overlay"
  const once = ensureNoTextPromptSuffix(builtClean);
  assert.equal(once, builtClean);
  const fresh = ensureNoTextPromptSuffix('Cinematic portrait in morning light');
  assert.ok(!/text overlay/i.test(fresh));
  assert.ok(/no text|zero text/i.test(fresh));

  // buildExternalRenderPromptForFrame & buildShotContinuityPlan must not leak Vietnamese names/locations/blocking
  const frame = {
    id: 'scene-1-shot-1a',
    kind: 'scene' as const,
    label: 'Cảnh 1 · Góc 1A',
    sceneNumber: 1,
    shotCode: '1A',
    cameraAngle: 'medium_two_shot' as const,
    isSceneAnchor: true,
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    spatialBlocking: 'CHAR_01 đứng bên trái nhìn sang phải về phía CHAR_02 đứng bên phải theo trục 180 độ',
    aspectRatio: '9:16' as const,
    basePromptEn:
      'Medium two-shot of CHAR_01 checking a small expense notebook across the teak dining table while CHAR_02 calmly shows her phone screen, warm afternoon sunlight.',
    cleanPrompt: builtClean,
    excludedFields: [],
    videoPrompt: null
  };

  const extStd = buildExternalRenderPromptForFrame({
    frame,
    characters: SAMPLE_CHARS,
    sceneBible: [SAMPLE_LOCATION],
    format: 'standard'
  });
  assert.equal(hasVietnameseText(extStd.promptEn), false, `External standard leaked VN: ${extStd.promptEn}`);

  const extMj = buildExternalRenderPromptForFrame({
    frame,
    characters: SAMPLE_CHARS,
    sceneBible: [SAMPLE_LOCATION],
    format: 'midjourney'
  });
  assert.equal(hasVietnameseText(extMj.promptEn), false, `External MJ leaked VN: ${extMj.promptEn}`);
  assert.ok(!/\bno text\b/i.test(extMj.promptEn.split('--ar')[0]));

  const plan = buildShotContinuityPlan({
    frame,
    characters: SAMPLE_CHARS,
    sceneBible: [SAMPLE_LOCATION],
    availableCharacterSheetIds: new Set(['char_1', 'char_2']),
    provider: 'gemini'
  });
  assert.equal(hasVietnameseText(plan.finalPromptEn), false, `Plan leaked VN: ${plan.finalPromptEn}`);
});

test('Helper utilities clean reference labels, translate Vietnamese blocking, and summarize batch audits', () => {
  assert.equal(
    cleanReferenceLabelEn('Portrait Reference Sheet (3-angle close-up) for CHAR_01 (Mẹ chồng)'),
    'Portrait Reference Sheet (3-angle close-up) for CHAR_01'
  );
  assert.equal(extractVietnameseSegments('CHAR_01 (Mẹ chồng) ở Phòng ăn').length >= 3, true);
  assert.equal(
    hasVietnameseText(stripVietnameseFromEnglishPrompt('Shot of CHAR_01 (Mẹ chồng) in dining room.')),
    false
  );
  const translatedBlocking = translateCommonVietnameseBlocking(
    'Qua vai CHAR_01 bên trái, nhìn sang CHAR_02 bên phải theo trục 180 độ'
  );
  assert.equal(hasVietnameseText(translatedBlocking), false);
  assert.ok(/left|right|shoulder|180-degree/i.test(translatedBlocking));

  const r1 = auditImagePrompt('Short vague scene', {
    target: 'external_standard',
    kind: 'shot',
    characters: [SAMPLE_CHARS[0]]
  });
  const r2 = auditImagePrompt(buildCharacterPortraitPromptEn(SAMPLE_CHARS[0]), {
    target: 'external_standard',
    kind: 'portrait',
    characters: [SAMPLE_CHARS[0]]
  });
  const summary = summarizeBatchPromptAudit([r1, r2]);
  assert.equal(summary.totalCount, 2);
  assert.equal(summary.passCount, 1);
  assert.equal(summary.failCount, 1);
  assert.ok(summary.averageScore > 0 && summary.averageScore < 100);
});

test('Regression: mixed VN+EN action preserves English clause, Horde compacts on word boundaries without duplicates, Cover auto-fixes framing', () => {
  const mixedFrame = {
    id: 'scene-1-shot-1a',
    kind: 'scene' as const,
    label: 'Cảnh 1 · Góc 1A',
    sceneNumber: 1,
    shotCode: '1A',
    cameraAngle: 'establishing_wide' as const,
    isSceneAnchor: true,
    locationId: 'LOC_01',
    charactersPresent: ['CHAR_01', 'CHAR_02'],
    spatialBlocking: 'Mẹ chồng ngồi bên trái bàn ăn, con dâu ngồi đối diện bên phải',
    aspectRatio: '9:16' as const,
    basePromptEn:
      'Wide master shot of mẹ chồng flipping a blue notebook aggressively at the dining table while con dâu listens calmly, clean background space for text overlay, no text, no watermark',
    cleanPrompt: '',
    excludedFields: [],
    videoPrompt: null
  };

  const ext = buildExternalRenderPromptForFrame({
    frame: mixedFrame,
    characters: SAMPLE_CHARS,
    sceneBible: [SAMPLE_LOCATION],
    format: 'standard'
  });
  assert.equal(hasVietnameseText(ext.promptEn), false);
  assert.ok(ext.promptEn.includes('flipping a blue notebook'), `English action must be preserved: ${ext.promptEn}`);

  const coverFix = autoFixImagePrompt(
    'A woman standing in a room looking serious, no text, no typography',
    {
      target: 'external_standard',
      kind: 'cover',
      aspectRatio: '9:16',
      characters: [SAMPLE_CHARS[0]],
      matchedLocation: SAMPLE_LOCATION
    }
  );
  assert.ok(coverFix.reportAfter.totalScore >= 95, `Expected cover score >= 95, got ${coverFix.reportAfter.totalScore}`);
  assert.ok(!coverFix.reportAfter.issues.some((i) => i.id === 'missing_camera_framing'));

  const hordeCompact = compactPromptForAiHorde(ext.promptEn, 560, {
    target: 'in_app_horde',
    kind: 'shot',
    cameraAngle: 'establishing_wide',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });
  assert.ok(hordeCompact.length <= 560);
  assert.ok(!/\bCamera Framing\b/i.test(hordeCompact), 'Wrapper labels should be stripped in compact Horde prompt');
  assert.ok(!/silver-rimmed read\b/i.test(hordeCompact), 'Must not truncate words mid-token');
  assert.ok(/CHAR_01/i.test(hordeCompact) && /CHAR_02/i.test(hordeCompact), 'Horde compact must preserve both characters');
  assert.ok(/dining table|pendant|daylight|teak/i.test(hordeCompact), `Horde compact must preserve locked location & lighting: ${hordeCompact}`);
});

test('Regression: Vietnamese-only character DNA and empty scene_bible still synthesize clean English Character & Scene DNA', () => {
  const vnOnlyChar: ChannelCharacter = {
    id: 'vn_char_1',
    ownerId: 'u1',
    channelId: 'ch1',
    code: 'CHAR_01',
    name: 'Mẹ chồng',
    roleVi: 'Mẹ chồng nghiêm khắc',
    visualDnaVi: 'Phụ nữ trung niên 58 tuổi, tóc búi gọn, ánh mắt sắc sảo',
    visualDnaEn: 'Phụ nữ trung niên 58 tuổi, tóc búi gọn, ánh mắt sắc sảo',
    defaultOutfitEn: 'Áo bà ba xanh đậm truyền thống',
    isLocked: true,
    createdAt: '',
    updatedAt: ''
  };

  const resolvedSpec = resolveConcreteCharacterVisualSpec(vnOnlyChar);
  assert.equal(hasVietnameseText(resolvedSpec.visualDnaEn), false, 'Resolved visualDnaEn must be pure English');
  assert.ok(resolvedSpec.visualDnaEn.length >= 25, 'Resolved visualDnaEn must be concrete');
  assert.equal(hasVietnameseText(resolvedSpec.defaultOutfitEn), false, 'Resolved outfit must be pure English');
  assert.ok(resolvedSpec.defaultOutfitEn.length >= 12, 'Resolved outfit must be concrete');

  const vnLoanwordChar: ChannelCharacter = {
    ...vnOnlyChar,
    id: 'vn_char_2',
    code: 'CHAR_02',
    name: 'Lan',
    roleVi: 'Người vợ',
    visualDnaEn: 'Phụ nữ Việt Nam 31 tuổi, tóc đen dài buộc thấp, gương mặt dịu dàng',
    defaultOutfitEn: 'Áo sơ mi cotton màu trắng kem và tạp dề vải lanh màu xanh ô liu',
    signaturePropsEn: 'bát canh nóng'
  };
  const resolvedLoanword = resolveConcreteCharacterVisualSpec(vnLoanwordChar);
  assert.equal(hasVietnameseText(resolvedLoanword.defaultOutfitEn), false);
  assert.ok(
    !/\b(lanh|xanh|liu|kem)\b/i.test(resolvedLoanword.defaultOutfitEn),
    `Vietnamese outfit must not leak mangled diacritic-less fragments: ${resolvedLoanword.defaultOutfitEn}`
  );
  assert.ok(/\b(blouse|shirt|trousers|dress|jacket|polo)\b/i.test(resolvedLoanword.defaultOutfitEn));

  const legacyFrame = {
    id: 'scene-1',
    kind: 'scene' as const,
    label: 'Cảnh 1',
    sceneNumber: 1,
    aspectRatio: '9:16' as const,
    basePromptEn: 'Tense evening dinner conversation over a family notebook',
    cleanPrompt: 'Tense evening dinner conversation over a family notebook',
    excludedFields: [],
    videoPrompt: null
  };

  const synthBible = resolveEffectiveSceneBible({
    sceneBible: [],
    frames: [legacyFrame],
    visualStyleGuide: 'Warm cinematic Vietnamese family drama'
  });
  assert.equal(synthBible.length, 1);
  assert.equal(synthBible[0].id, 'LOC_01');
  assert.equal(hasVietnameseText(synthBible[0].settingDnaEn), false);
  assert.ok(/dining|table|interior|room/i.test(synthBible[0].settingDnaEn));

  const pack = buildFullExternalRenderPack({
    topicTitle: 'Legacy Storyboard',
    frames: [legacyFrame],
    characters: [vnOnlyChar],
    sceneBible: [],
    aspectRatio: '9:16',
    format: 'standard'
  });
  assert.equal(pack.locations.length, 1);
  assert.equal(pack.shots.length, 1);
  const shotPrompt = pack.shots[0].promptEn;
  assert.equal(hasVietnameseText(shotPrompt), false, `Pack shot must have zero Vietnamese: ${shotPrompt}`);
  assert.ok(/CHARACTERS IN FRAME/i.test(shotPrompt), `Shot must include CHARACTERS IN FRAME: ${shotPrompt}`);
  assert.ok(/LOCKED ENVIRONMENT \(LOC_01\)/i.test(shotPrompt), `Shot must include LOCKED ENVIRONMENT: ${shotPrompt}`);
  assert.ok(/CHAR_01/i.test(shotPrompt));
});

test('Regression: Multi-location scene_bible matches right location when location_id is omitted and never returns null', () => {
  const loc2: SceneBibleEntry = {
    id: 'LOC_02',
    nameVi: 'Quán cà phê hiện đại',
    settingDnaEn: 'Sunlit modern neighborhood coffee shop with oak tables and large glass windows',
    lightingTimeEn: 'Bright morning window sunlight',
    keyPropsEn: 'iced coffee glasses, open notebook',
    colorPaletteEn: 'warm espresso brown, sunlit cream'
  };

  const cafeFrame = {
    id: 'scene-2',
    kind: 'scene' as const,
    label: 'Cảnh 2',
    sceneNumber: 2,
    aspectRatio: '9:16' as const,
    basePromptEn: 'Medium shot of two friends chatting over iced coffee by a sunny window',
    cleanPrompt: 'Medium shot of two friends chatting over iced coffee by a sunny window',
    excludedFields: [],
    videoPrompt: null
  };
  const genericCover = {
    id: 'cover',
    kind: 'cover' as const,
    label: 'Ảnh bìa',
    sceneNumber: null,
    aspectRatio: '9:16' as const,
    basePromptEn: 'High contrast editorial vertical portrait, dramatic mood',
    cleanPrompt: 'High contrast editorial vertical portrait, dramatic mood',
    excludedFields: [],
    videoPrompt: null
  };

  const matchedCafe = resolveLocationForFrame({
    frame: cafeFrame,
    sceneBible: [SAMPLE_LOCATION, loc2]
  });
  assert.equal(matchedCafe?.id, 'LOC_02', 'Should match LOC_02 cafe by keywords when location_id is omitted');

  const matchedCover = resolveLocationForFrame({
    frame: genericCover,
    sceneBible: [SAMPLE_LOCATION, loc2]
  });
  assert.equal(matchedCover?.id, 'LOC_01', 'Should safely fall back to LOC_01 instead of null');
});

test('Regression: auditImagePrompt & autoFixImagePrompt upgrade vague generic prompts with concrete Character DNA + Locked Location across Standard & Midjourney', () => {
  const vaguePrompt = 'A woman wearing a shirt standing in a room, cinematic lighting, no text, no typography';

  const auditBefore = auditImagePrompt(vaguePrompt, {
    target: 'external_standard',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });
  assert.ok(
    auditBefore.issues.some((i) => i.id === 'shot_unreferenced_characters'),
    'Audit must flag missing concrete CHAR_01/CHAR_02 DNA even when generic "woman/shirt" appears'
  );
  assert.ok(
    auditBefore.issues.some((i) => i.id === 'missing_locked_location_details'),
    'Audit must flag missing LOC_01 details even when generic "room" appears'
  );

  const fixedStd = autoFixImagePrompt(vaguePrompt, {
    target: 'external_standard',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });
  assert.ok(/CHAR_01/i.test(fixedStd.fixedPrompt) && /CHAR_02/i.test(fixedStd.fixedPrompt), 'Fixed standard prompt must inject CHAR_01 & CHAR_02');
  assert.ok(/LOC_01|dark teak wooden dining table/i.test(fixedStd.fixedPrompt), 'Fixed standard prompt must inject LOC_01 setting');
  assert.ok(fixedStd.reportAfter.totalScore >= 90, `Expected fixed score >= 90, got ${fixedStd.reportAfter.totalScore}`);

  const fixedMj = autoFixImagePrompt(vaguePrompt, {
    target: 'external_midjourney',
    kind: 'shot',
    aspectRatio: '9:16',
    cameraAngle: 'medium_two_shot',
    characters: SAMPLE_CHARS,
    matchedLocation: SAMPLE_LOCATION
  });
  const mjBody = fixedMj.fixedPrompt.split('--ar')[0];
  assert.ok(/CHAR_01/i.test(mjBody) && /CHAR_02/i.test(mjBody), `Fixed Midjourney prompt must keep both characters: ${mjBody}`);
  assert.ok(/dining table|LOC_01|teak/i.test(mjBody), `Fixed Midjourney prompt must keep locked environment: ${mjBody}`);
  assert.ok(fixedMj.reportAfter.totalScore >= 85, `Expected Midjourney score >= 85, got ${fixedMj.reportAfter.totalScore}`);
});


