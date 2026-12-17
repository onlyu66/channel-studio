import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMON_AGENT_RULES,
  DEFAULT_AGENTS_CONFIG,
  PLATFORM_PROFILE_DRAFT_INSTRUCTION,
  SYSTEM_INSTRUCTION_VERSION
} from './agents.config';
import { OPTIMIZATION_CONSTANTS } from './optimization.config';
import { AgentId } from '../types/domain';

const V7_BASELINE_LENGTHS: Record<AgentId, number> = {
  research: 4162,
  strategy: 3996,
  planner: 3907,
  script: 6847,
  packaging: 4075,
  production: 5645,
  image_gen: 13350,
  video_gen: 10055,
  video_edit: 4899,
  qa: 4381,
  post_publisher: 3901,
  analytics: 3257,
  adapter: 3590
};

test('v8-precision-craft version & 4-section XML structure across all 13 agents', () => {
  assert.equal(OPTIMIZATION_CONSTANTS.SYSTEM_INSTRUCTION_VERSION, 'v8-precision-craft');
  assert.equal(SYSTEM_INSTRUCTION_VERSION, 'v8-precision-craft');
  assert.equal(OPTIMIZATION_CONSTANTS.MAX_APPROVED_CONTEXT_CHARS, 16000);

  const agentIds = Object.keys(DEFAULT_AGENTS_CONFIG) as AgentId[];
  assert.equal(agentIds.length, 13);

  for (const id of agentIds) {
    const prompt = DEFAULT_AGENTS_CONFIG[id].systemInstruction;
    assert.ok(prompt.includes('<role>'), `${id} missing <role>`);
    assert.ok(prompt.includes('<core_rules>'), `${id} missing <core_rules>`);
    assert.ok(prompt.includes('<quality_bar>'), `${id} missing <quality_bar>`);
    assert.ok(prompt.includes('<output_rules>'), `${id} missing <output_rules>`);
  }

  assert.ok(PLATFORM_PROFILE_DRAFT_INSTRUCTION.includes('<role>'));
  assert.ok(PLATFORM_PROFILE_DRAFT_INSTRUCTION.includes('<core_rules>'));
  assert.ok(PLATFORM_PROFILE_DRAFT_INSTRUCTION.includes('<output_rules>'));
});

test('100% generic prompts: zero hardcoded narrow drama/niche script tropes across COMMON_AGENT_RULES and all 13 agents', () => {
  const forbiddenNicheExamples = [
    /khăn\s+tang/i,
    /sổ\s+chợ/i,
    /bàn\s+thờ/i,
    /xô\s+nước/i,
    /tạp\s+dề/i
  ];

  const targets: Array<[string, string]> = [
    ['COMMON_AGENT_RULES', COMMON_AGENT_RULES],
    ['PLATFORM_PROFILE_DRAFT_INSTRUCTION', PLATFORM_PROFILE_DRAFT_INSTRUCTION],
    ...(Object.entries(DEFAULT_AGENTS_CONFIG).map(([id, cfg]) => [id, cfg.systemInstruction]) as Array<
      [string, string]
    >)
  ];

  for (const [label, text] of targets) {
    for (const pattern of forbiddenNicheExamples) {
      assert.doesNotMatch(
        text,
        pattern,
        `${label} must stay 100% generic and not contain narrow example ${pattern}`
      );
    }
  }
});

test('Character budgets strictly enforced: image_gen and video_gen shrink, all others <= +15% vs v7 and < 13000 chars', () => {
  assert.ok(
    COMMON_AGENT_RULES.length <= Math.ceil(2038 * 1.15),
    `COMMON_AGENT_RULES length ${COMMON_AGENT_RULES.length} exceeded +15% budget`
  );

  const imageLen = DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction.length;
  const videoLen = DEFAULT_AGENTS_CONFIG.video_gen.systemInstruction.length;
  assert.ok(imageLen <= 12200, `image_gen length ${imageLen} must be <= 12200 (v7 was 13350)`);
  assert.ok(videoLen <= 9800, `video_gen length ${videoLen} must be <= 9800 (v7 was 10055)`);

  for (const [id, baseline] of Object.entries(V7_BASELINE_LENGTHS) as Array<[AgentId, number]>) {
    const len = DEFAULT_AGENTS_CONFIG[id].systemInstruction.length;
    assert.ok(len < 13000, `${id} length ${len} must stay well below Firestore 15000 limit`);
    if (id !== 'image_gen' && id !== 'video_gen') {
      const cap = Math.ceil(baseline * 1.15);
      assert.ok(
        len <= cap,
        `${id} length ${len} exceeded +15% cap (${cap}) vs v7 baseline (${baseline})`
      );
    }
  }
});

test('Core v8 prompt rules present across COMMON_AGENT_RULES, script, production, image_gen, video_gen, video_edit, qa, adapter', () => {
  // COMMON_AGENT_RULES
  assert.match(COMMON_AGENT_RULES, /contentGenreNotes/);
  assert.match(COMMON_AGENT_RULES, /resources/);
  assert.match(COMMON_AGENT_RULES, /channel_style_lock/);
  assert.match(COMMON_AGENT_RULES, /target_duration_policy/);
  assert.match(COMMON_AGENT_RULES, /auto/);
  assert.match(COMMON_AGENT_RULES, /\*_en/);
  assert.match(COMMON_AGENT_RULES, /'\.\.\.'/);
  assert.match(COMMON_AGENT_RULES, /\\"/);
  assert.match(COMMON_AGENT_RULES, /Self-Audit/i);

  // Research / Strategy / Planner niche coverage & resources
  assert.match(DEFAULT_AGENTS_CONFIG.research.systemInstruction, /tiểu ngách/);
  assert.match(DEFAULT_AGENTS_CONFIG.research.systemInstruction, /resources/);
  assert.match(DEFAULT_AGENTS_CONFIG.strategy.systemInstruction, /tiểu ngách/);
  assert.match(DEFAULT_AGENTS_CONFIG.planner.systemInstruction, /tiểu ngách/);

  // Script: Video vs Non-video & all 3 script_modes
  const scriptPrompt = DEFAULT_AGENTS_CONFIG.script.systemInstruction;
  assert.match(scriptPrompt, /ĐỊNH DẠNG VIDEO/i);
  assert.match(scriptPrompt, /ĐỊNH DẠNG PHI-VIDEO/i);
  assert.match(scriptPrompt, /dialogue_screenplay/);
  assert.match(scriptPrompt, /narrator_voiceover/);
  assert.match(scriptPrompt, /hybrid/);

  // Production: keeps CHẾ ĐỘ AI VIDEO + 2-state styleLock
  const prodPrompt = DEFAULT_AGENTS_CONFIG.production.systemInstruction;
  assert.match(prodPrompt, /CHẾ ĐỘ AI VIDEO/);
  assert.match(prodPrompt, /channel_style_lock/);

  // Image Gen: 2-state styleLock + all 6 Linter codes + preserved markers
  const imgPrompt = DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction;
  assert.match(imgPrompt, /channel_style_lock/);
  assert.match(imgPrompt, /Khi CÓ <channel_style_lock>/);
  assert.match(imgPrompt, /Khi KHÔNG có <channel_style_lock>/);
  assert.match(imgPrompt, /PROP_DUPLICATION_RISK/);
  assert.match(imgPrompt, /LIPSYNC_OCCLUSION/);
  assert.match(imgPrompt, /RED_SMUDGE_BLOOD_RISK/);
  assert.match(imgPrompt, /FULL_BODY_HEAVY_LOCOMOTION/);
  assert.match(imgPrompt, /WET_SHEER_FABRIC_RISK/);
  assert.match(imgPrompt, /HEAVY_PROP_ONE_HAND_RISK/);
  assert.match(imgPrompt, /outfit_override_en/);
  assert.match(imgPrompt, /static_overlay_in_post/);

  // Video Gen: 2-state styleLock + all 13 Linter codes + <= 38 words guard
  const vidPrompt = DEFAULT_AGENTS_CONFIG.video_gen.systemInstruction;
  assert.match(vidPrompt, /channel_style_lock/);
  assert.match(vidPrompt, /Khi CÓ <channel_style_lock>/);
  assert.match(vidPrompt, /Khi KHÔNG có <channel_style_lock>/);
  assert.match(vidPrompt, /BLOCKING_DRIFT_6A_6B/);
  assert.match(vidPrompt, /MOTION_PROMPT_BLOATED/);
  assert.match(vidPrompt, /38 từ/);
  assert.match(vidPrompt, /ACTION_DRIFT_6A_6B/);
  assert.match(vidPrompt, /CAUSALITY_PREMATURE_RESULT/);
  assert.match(vidPrompt, /LIPSYNC_OCCLUSION/);
  assert.match(vidPrompt, /FULL_BODY_HEAVY_LOCOMOTION/);
  assert.match(vidPrompt, /HEAVY_PROP_ONE_HAND_RISK/);
  assert.match(vidPrompt, /VOICEOVER_SPEAKER_MISMATCH/);
  assert.match(vidPrompt, /ACCENT_INCONSISTENCY/);
  assert.match(vidPrompt, /UNRESOLVED_SETUP_ACTION/);
  assert.match(vidPrompt, /VANISHING_CHARACTER_RISK/);
  assert.match(vidPrompt, /CAMERA_MONOTONY_WARNING/);
  assert.match(vidPrompt, /DURATION_TARGET_DRIFT/);

  // Video Edit & QA styleLock / resources
  assert.match(DEFAULT_AGENTS_CONFIG.video_edit.systemInstruction, /channel_style_lock/);
  assert.match(DEFAULT_AGENTS_CONFIG.qa.systemInstruction, /resources/);
  assert.match(DEFAULT_AGENTS_CONFIG.qa.systemInstruction, /channel_style_lock/);

  // Adapter: strict mode branch separation
  const adapterPrompt = DEFAULT_AGENTS_CONFIG.adapter.systemInstruction;
  assert.match(adapterPrompt, /REPURPOSE/);
  assert.match(adapterPrompt, /MIGRATE/);
  assert.match(adapterPrompt, /adapted_content/);
  assert.match(adapterPrompt, /handoff_package/);
});
