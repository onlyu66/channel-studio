import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI,
  isFirestoreResourceExhaustedError,
  isFirestoreWriteQuotaExhausted,
  resetFirestoreWriteGuardForTest,
  resetFirestoreWriteQuotaCircuitBreakerForTest,
  trackFirestoreWriteForDevGuard
} from './firestoreWriteGuard';
import {
  applyPackagingEnrichment,
  buildOfflineWave2SavePayload,
  buildPackagingEnrichRequest,
  buildShortCoverText,
  executeWave2SaveWithTimeout,
  generatePackagingOffline,
  generatePostPublisherOffline,
  MISSING_STEP_7_QA_REMINDER_VI,
  stripUndefinedDeep,
  type OfflineWave2Meta
} from './offlineWave2Generators';
import { countWords } from './offlineWave1Generators';
import { parseAndValidateImportedAgentJson } from './agentJsonImportHelper';
import type {
  AgentOutput,
  CalendarItem,
  Channel,
  PlatformProfile
} from '../types/domain';

const SAMPLE_CHANNEL: Channel = {
  id: 'chan_w2',
  ownerId: 'uid_test',
  name: 'Chuyện Đời Thường 9:16',
  platformId: 'facebook',
  channelType: 'Fanpage',
  status: 'active',
  profile: {
    niche: 'Drama gia đình & bài học ứng xử',
    audience: 'Người trẻ và gia đình Việt 22-45 tuổi',
    tone: 'Chân thật, kịch tính vừa đủ, dễ đồng cảm',
    contentLanguage: 'Tiếng Việt',
    contentGenre: 'short_film_drama',
    goals90d: 'Tăng tương tác bình luận và giữ chân',
    monetization: '',
    resources: { hoursPerWeek: 10, adBudget: '0', tools: 'AI', showFace: false },
    competitors: [],
    scaleConditions: { minWeeks: 4, minWinningFormats: 2, maxHoursPerContent: 2, signals: [] }
  },
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  schemaVersion: 3
};

const SAMPLE_PLATFORM: PlatformProfile = {
  id: 'facebook',
  ownerId: 'uid_test',
  name: 'Facebook',
  icon: 'Share2',
  isDefault: true,
  channelTypes: ['Fanpage'],
  formats: [{ id: 'reels', name: 'Reels', spec: '9:16' }],
  distribution: 'Ưu tiên giữ chân và bình luận thảo luận.',
  hookGuidelines: 'Hook mạnh trong 3 giây đầu.',
  keyMetrics: [{ id: 'views', label: 'Views', hint: 'Lượt xem' }],
  restrictions: '',
  ctaMechanisms: 'Bình luận tranh luận',
  monetization: '',
  lastCheckedAt: null,
  sources: [],
  needsVerification: true,
  updatedAt: '2026-12-30T00:00:00.000Z'
};

const SAMPLE_ITEM: CalendarItem = {
  id: 'item_w2_ep01',
  ownerId: 'uid_test',
  channelId: 'chan_w2',
  day: 3,
  topic: 'Đêm giao thừa giữ con dâu trong nhà',
  formatId: 'reels',
  goal: 'tăng bình luận tranh luận',
  pillar: 'Chuyện gia đình',
  contentGenre: 'short_film_drama',
  origin: 'manual',
  status: 'in_progress',
  basedOn: { script: 2 },
  publishedAt: null,
  publishedUrl: null,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  schemaVersion: 3
};

const SAMPLE_SCRIPT_OUTPUT: AgentOutput = {
  id: 'out_script_w2_v2',
  ownerId: 'uid_test',
  channelId: 'chan_w2',
  agentId: 'script',
  itemId: SAMPLE_ITEM.id,
  version: 2,
  status: 'approved',
  inherited: false,
  notes: 'Kịch bản mẫu có CHAR_01, CHAR_02, LOC_01, CTA và SILENT',
  contextSent: '',
  inputHash: 'hash_script_2',
  basedOn: {},
  platformIdAtCreation: 'facebook',
  result: {
    core: {
      key_message: 'Tình thương thật sự là biết đặt sự an toàn của người thân lên trên định kiến cũ.',
      content_genre: 'short_film_drama',
      script_mode: 'dialogue_screenplay',
      story_beats: [
        'CHAR_01 đau bụng dữ dội trong phòng khách LOC_01 đêm giao thừa.',
        'CHAR_02 đứng chắn cửa vì mê tín mùng một không được xuất hành.',
        'CHAR_01 gục xuống khiến CHAR_02 bật khóc nhận ra sai lầm.'
      ],
      evidence: ['Chiếc chìa khóa rơi xuống nền gạch', 'Bàn tay CHAR_01 siết chặt bụng bầu']
    },
    platform: {
      hooks: [
        'Đêm giao thừa vợ đau đẻ mà mẹ chồng đứng chắn cửa!',
        'Chỉ vì một câu kiêng kỵ mà suýt mất cả hai mẹ con.'
      ],
      script: {
        hook: 'Đêm giao thừa, Lan (CHAR_01) ôm bụng đau quặn ngay giữa phòng khách LOC_01.',
        problem: 'Bà Tuyết (CHAR_02) chặn cửa không cho ra viện vì sợ xui đầu năm.',
        main: 'Hai mẹ con giằng co căng thẳng, tiếng pháo hoa vang lên ngoài sân.',
        climax: 'Lan khuỵu xuống sàn, Bà Tuyết hoảng hốt quỳ xuống ôm con dâu và tự mở cửa.',
        cta: 'Nếu rơi vào hoàn cảnh đêm giao thừa đó, bạn sẽ chọn nghe lời mẹ chồng hay phá lệ đưa đi viện ngay?'
      },
      dialogue_lines: [
        {
          scene_no: 1,
          speaker_code: 'CHAR_01',
          speaker_name: 'Lan',
          emotion_tone: 'Đau đớn, gấp gáp',
          stage_direction: 'Ôm bụng bầu ngồi trên ghế gỗ LOC_01',
          line_vi: 'Mẹ ơi con đau lắm, cho con đi viện ngay đi!'
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_02',
          speaker_name: 'Bà Tuyết',
          emotion_tone: 'Nghiêm nghị, lạnh lùng',
          stage_direction: 'Đứng chắn trước cửa chính',
          line_vi: 'Đợi qua giờ giao thừa rồi tính, ra ngoài lúc này xui cả năm!'
        },
        {
          scene_no: 1,
          speaker_code: 'SILENT',
          speaker_name: 'SILENT',
          emotion_tone: 'Căng thẳng, nín thở',
          stage_direction: 'Lan khuỵu xuống sàn gạch, rơi chìa khóa kêu leng keng',
          line_vi: ''
        },
        {
          scene_no: 1,
          speaker_code: 'CHAR_02',
          speaker_name: 'Bà Tuyết',
          emotion_tone: 'Hoảng hốt, hối hận',
          stage_direction: 'Chạy tới đỡ con dâu',
          line_vi: 'Mẹ sai rồi con ơi, đi viện ngay thôi!'
        }
      ],
      on_screen_captions: [
        'Mẹ chồng chặn cửa đêm giao thừa',
        'Kiêng kỵ hay mạng người quan trọng hơn?'
      ],
      voiceover_clean:
        'Mẹ ơi con đau lắm, cho con đi viện ngay đi! Đợi qua giờ giao thừa rồi tính, ra ngoài lúc này xui cả năm! Mẹ sai rồi con ơi, đi viện ngay thôi!',
      format_id: 'reels'
    },
    assumptions: [],
    verify_next: [],
    sources: []
  },
  createdAt: '2026-12-30T10:00:00.000Z',
  approvedAt: '2026-12-30T10:05:00.000Z',
  schemaVersion: 3
};

const SAMPLE_QA_OUTPUT: AgentOutput = {
  id: 'out_qa_w2_v1',
  ownerId: 'uid_test',
  channelId: 'chan_w2',
  agentId: 'qa',
  itemId: SAMPLE_ITEM.id,
  version: 1,
  status: 'approved',
  inherited: false,
  notes: 'QA mẫu',
  contextSent: '',
  inputHash: 'hash_qa_1',
  basedOn: { script: 2 },
  platformIdAtCreation: 'facebook',
  result: {
    core: { summary: 'Còn 1 cảnh báo vừa cần lưu ý ở Bước 6b.' },
    platform: {
      scores: { positioning: 9, appeal: 8.5, honesty: 9, originality: 8.5, policy: 9 },
      total: 8.8,
      pass: true,
      issues: [
        { severity: 'medium', text: '[6b · 1B] Kiểm tra nhịp nghỉ 0.4s trước câu cao trào.' }
      ],
      required_fixes: ['Kiểm tra nhịp nghỉ 0.4s trước câu cao trào.'],
      agent_to_redo: ''
    },
    assumptions: [],
    verify_next: [],
    sources: []
  },
  createdAt: '2026-12-30T11:00:00.000Z',
  approvedAt: '2026-12-30T11:01:00.000Z',
  schemaVersion: 3
};

test('Bước 5 & Bước 7b offline vượt qua parseAndValidateImportedAgentJson với 0 lỗi', () => {
  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT],
    outputId: 'out_pkg_fixed_1',
    chainId: 'chain_w2_test',
    nowIso: '2026-12-31T10:00:00.000Z'
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  assert.equal(pkg.metrics.validationErrorCount, 0);
  const pkgRevalidated = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(pkg.result),
    agentId: 'packaging',
    itemId: SAMPLE_ITEM.id
  });
  assert.equal(pkgRevalidated.ok, true);
  assert.equal(pkgRevalidated.errors.length, 0);

  const pkgMeta = pkg.result.core.offline_generated_meta as OfflineWave2Meta;
  assert.equal(pkgMeta.isOfflineGenerated, true);
  assert.equal(pkgMeta.parentOutputId, SAMPLE_SCRIPT_OUTPUT.id);
  assert.equal(pkgMeta.chainId, 'chain_w2_test');
  assert.equal(pkgMeta.sourceScriptVersion, 2);
  assert.equal(pkg.output.status, 'draft');
  assert.equal(pkg.output.approvedAt, null);

  const pub = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingOutput: pkg.output,
    qaOutput: SAMPLE_QA_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT, pkg.output, SAMPLE_QA_OUTPUT],
    outputId: 'out_pub_fixed_1',
    nowIso: '2026-12-31T10:05:00.000Z'
  });

  assert.equal(pub.ok, true);
  if (!pub.ok) return;

  assert.equal(pub.metrics.validationErrorCount, 0);
  const pubRevalidated = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(pub.result),
    agentId: 'post_publisher',
    itemId: SAMPLE_ITEM.id
  });
  assert.equal(pubRevalidated.ok, true);
  assert.equal(pubRevalidated.errors.length, 0);
  assert.equal(pub.output.status, 'draft');
  assert.equal(pub.output.approvedAt, null);
});

test('Bước 5 luôn trả đủ 3 caption_options, cover_text 3–6 chữ, hashtag chuẩn # và không trùng', () => {
  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT]
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  const captions = pkg.result.platform.caption_options as string[];
  assert.equal(captions.length, 3);
  assert.ok(captions.every((c) => c.trim().length > 0));
  assert.equal(new Set(captions).size, 3);

  const coverText = String(pkg.result.platform.cover_text);
  const coverWords = countWords(coverText);
  assert.ok(coverWords >= 3 && coverWords <= 7, `cover_text "${coverText}" has ${coverWords} words`);
  assert.equal(/[.,!?;:]$/.test(coverText), false);

  const hashtags = pkg.result.platform.hashtags_or_keywords as string[];
  assert.ok(hashtags.length >= 3);
  assert.ok(hashtags.every((h) => /^#[a-z0-9]+$/.test(h)));
  assert.equal(new Set(hashtags).size, hashtags.length);
  assert.equal(hashtags.includes('#dramaphim'), false);

  assert.equal(
    pkg.result.platform.discussion_question,
    'Nếu rơi vào hoàn cảnh đêm giao thừa đó, bạn sẽ chọn nghe lời mẹ chồng hay phá lệ đưa đi viện ngay?'
  );

  // Kiểm thử thêm helper buildShortCoverText với input quá ngắn / quá dài / đầy dấu câu / đuôi lơ lửng
  const shortFixed = buildShortCoverText(['Ồ!']);
  assert.ok(countWords(shortFixed) >= 3 && countWords(shortFixed) <= 7);
  const longFixed = buildShortCoverText(['Một câu rất dài có nhiều dấu câu, và kết thúc lửng của...']);
  assert.ok(countWords(longFixed) >= 3 && countWords(longFixed) <= 7);
  const symmetricFixed = buildShortCoverText(['Đàn ông mâm trên đàn bà mâm dưới và cái kết']);
  assert.ok(countWords(symmetricFixed) >= 3 && countWords(symmetricFixed) <= 7);
  assert.equal(symmetricFixed.toLowerCase().endsWith('đàn bà'), false);
  assert.equal(symmetricFixed, 'Cấm vợ ngồi chung mâm');
});

test('Bước 5 chạy sạch khi Bước 4 thiếu cta và rỗng hooks (fallback câu thoại cuối, bỏ qua SILENT)', () => {
  const scriptNoCtaNoHooks: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'out_script_no_cta',
    result: {
      ...SAMPLE_SCRIPT_OUTPUT.result,
      platform: {
        ...SAMPLE_SCRIPT_OUTPUT.result.platform,
        hooks: [],
        script: {
          ...(SAMPLE_SCRIPT_OUTPUT.result.platform.script as Record<string, unknown>),
          cta: '   '
        },
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_01',
            speaker_name: 'Lan',
            line_vi: 'Mẹ ơi con đau lắm, mở cửa đi!'
          },
          {
            scene_no: 1,
            speaker_code: 'SILENT',
            speaker_name: 'SILENT',
            stage_direction: 'CHIA_KHOA_ROI_SILENT_KHONG_DUOC_LOT',
            line_vi: ''
          }
        ]
      }
    }
  };

  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: scriptNoCtaNoHooks,
    existingOutputs: [scriptNoCtaNoHooks]
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  assert.equal(pkg.metrics.validationErrorCount, 0);
  const captions = pkg.result.platform.caption_options as string[];
  assert.equal(captions.length, 3);
  const coverWords = countWords(String(pkg.result.platform.cover_text));
  assert.ok(coverWords >= 3 && coverWords <= 6);

  const discussion = String(pkg.result.platform.discussion_question);
  assert.ok(discussion.includes('Mẹ ơi con đau lắm, mở cửa đi'));
  assert.equal(discussion.includes('SILENT'), false);
  assert.equal(discussion.includes('CHIA_KHOA_ROI'), false);
  assert.ok(pkg.warnings.some((w) => w.includes('cta')));
  assert.ok(pkg.warnings.some((w) => w.includes('hooks')));
});

test('Bước 5 & 7b báo rõ MISSING_STEP_4 và điều hướng về Bước 4 khi thiếu kịch bản', () => {
  const pkgMissing = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    existingOutputs: []
  });
  assert.equal(pkgMissing.ok, false);
  if (!pkgMissing.ok) {
    assert.equal(pkgMissing.errorCode, 'MISSING_STEP_4');
    assert.equal(pkgMissing.navigateToStep, 'script');
  }

  const pubMissing = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    existingOutputs: []
  });
  assert.equal(pubMissing.ok, false);
  if (!pubMissing.ok) {
    assert.equal(pubMissing.errorCode, 'MISSING_STEP_4');
    assert.equal(pubMissing.navigateToStep, 'script');
  }
});

test('Bước 5 bảo vệ bản approved (bật cảnh báo) và áp dụng AI Enrich giữ nguyên CTA gốc & meta', () => {
  const approvedPkg: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'out_pkg_approved_v1',
    agentId: 'packaging',
    version: 1,
    status: 'approved',
    result: {
      core: { summary: 'Approved' },
      platform: {
        caption_options: ['a', 'b', 'c'],
        cover_text: 'Chặn cửa đêm tết',
        hashtags_or_keywords: ['#phimngan'],
        pinned_or_first_comment: 'comment',
        discussion_question: 'Câu cũ?',
        rationale: 'r'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT, approvedPkg]
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;
  assert.equal(pkg.hasApprovedForStep, true);
  assert.equal(pkg.output.status, 'draft');
  assert.equal(pkg.output.version, 2);

  const reqPayload = buildPackagingEnrichRequest({
    tier: 'flash',
    item: SAMPLE_ITEM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingResult: pkg.result,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM
  });
  assert.equal(reqPayload.enrichTarget, 'packaging');

  const enriched = applyPackagingEnrichment({
    baseResult: pkg.result,
    enrichment: {
      hookVariants: ['Hook A/B số 1', 'Hook A/B số 2'],
      captionOptions: ['Cap AI 1 kịch tính', 'Cap AI 2 kể chuyện', 'Cap AI 3 tối giản'],
      rationaleNote: 'Tối ưu nhịp mở 3 giây đầu cho A/B test.'
    },
    modelUsed: 'gemini-test-flash'
  });

  assert.equal(enriched.platform.discussion_question, pkg.result.platform.discussion_question);
  assert.deepEqual(enriched.platform.caption_options, [
    'Cap AI 1 kịch tính',
    'Cap AI 2 kể chuyện',
    'Cap AI 3 tối giản'
  ]);
  assert.deepEqual(enriched.core.hook_variants, ['Hook A/B số 1', 'Hook A/B số 2']);
  const meta = enriched.core.offline_generated_meta as OfflineWave2Meta;
  assert.equal(meta.parentOutputId, SAMPLE_SCRIPT_OUTPUT.id);
  assert.equal(meta.sourceScriptVersion, 2);
  assert.equal(meta.aiModelUsed, 'gemini-test-flash');
  assert.equal(meta.aiPolishedCount, 5);

  const validated = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(enriched),
    agentId: 'packaging',
    itemId: SAMPLE_ITEM.id
  });
  assert.equal(validated.ok, true);
  assert.equal(validated.errors.length, 0);
});

test('Bước 7b chạy mượt ở cả 3 tổ hợp: đủ 4+5+7, thiếu 5 (fallback từ 4), và thiếu 7 (chèn nhắc QA)', () => {
  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT]
  });
  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  // Tổ hợp 1: Đủ 4 + 5 + 7
  const full = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingOutput: pkg.output,
    qaOutput: SAMPLE_QA_OUTPUT
  });
  assert.equal(full.ok, true);
  if (!full.ok) return;
  assert.deepEqual(full.metrics.sourcesUsed, ['4', '5', '7']);
  assert.equal(full.metrics.usedFallbackFromStep4, false);
  assert.equal(full.metrics.missingStep7Qa, false);
  assert.equal(full.metrics.validationErrorCount, 0);
  const fullChecks = full.result.platform.pre_publish_checks as string[];
  assert.ok(fullChecks.some((c) => c.includes('Bước 7 QA') && c.includes('8.8/10')));
  assert.ok(fullChecks.some((c) => c.includes('[QA Vừa]')));
  assert.equal(
    full.result.platform.final_caption,
    (pkg.result.platform.caption_options as string[])[1]
  );

  // Tổ hợp 2: Thiếu Bước 5 (4 + 7 -> fallback nội bộ từ Bước 4)
  const noStep5 = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingOutput: null,
    qaOutput: SAMPLE_QA_OUTPUT
  });
  assert.equal(noStep5.ok, true);
  if (!noStep5.ok) return;
  assert.deepEqual(noStep5.metrics.sourcesUsed, ['4', '7']);
  assert.equal(noStep5.metrics.usedFallbackFromStep4, true);
  assert.equal(noStep5.metrics.missingStep7Qa, false);
  assert.equal(noStep5.metrics.validationErrorCount, 0);
  assert.ok(String(noStep5.result.platform.final_title_or_hook).length > 0);
  assert.ok(String(noStep5.result.platform.final_caption).length > 0);
  assert.ok((noStep5.result.platform.hashtags as string[]).length > 0);
  assert.ok(String(noStep5.result.platform.first_comment).length > 0);
  assert.ok(noStep5.result.assumptions.some((a) => a.includes('Thiếu Bước 5')));
  assert.equal(
    (noStep5.result.core.offline_generated_meta as OfflineWave2Meta).usedFallbackFromStep4,
    true
  );

  // Tổ hợp 3: Thiếu Bước 7 (4 + 5 -> không chặn, chèn nhắc QA vào đầu pre_publish_checks)
  const noStep7 = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingOutput: pkg.output,
    qaOutput: null
  });
  assert.equal(noStep7.ok, true);
  if (!noStep7.ok) return;
  assert.deepEqual(noStep7.metrics.sourcesUsed, ['4', '5']);
  assert.equal(noStep7.metrics.usedFallbackFromStep4, false);
  assert.equal(noStep7.metrics.missingStep7Qa, true);
  assert.equal(noStep7.metrics.validationErrorCount, 0);
  const noQaChecks = noStep7.result.platform.pre_publish_checks as string[];
  assert.equal(noQaChecks[0], MISSING_STEP_7_QA_REMINDER_VI);
  assert.equal(
    (noStep7.result.core.offline_generated_meta as OfflineWave2Meta).missingStep7Qa,
    true
  );
  assert.ok(String(noStep7.result.platform.best_posting_window).includes('19:30–21:00'));

  // Kiểm chứng trường hợp lấy khung giờ tùy chỉnh từ PlatformProfile
  const customPlatform: PlatformProfile = {
    ...SAMPLE_PLATFORM,
    distribution: 'Khán giả online mạnh nhất vào 20:00–22:00 mỗi tối.'
  };
  const customWindowPub = generatePostPublisherOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: customPlatform,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    packagingOutput: pkg.output,
    qaOutput: null
  });
  assert.equal(customWindowPub.ok, true);
  if (customWindowPub.ok) {
    assert.ok(String(customWindowPub.result.platform.best_posting_window).includes('20:00–22:00'));
  }
});

test('Regression thực tế: "Chồng không cho vợ ngồi chung mâm..." sạch 4 lỗi cắt/ghép máy móc', () => {
  const realItem: CalendarItem = {
    ...SAMPLE_ITEM,
    id: 'item_mam_com_real',
    topic: 'Chồng không cho vợ ngồi chung mâm vì tư tưởng gia trưởng và cái kết'
  };

  const realScript: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'out_script_mam_com_v1',
    itemId: realItem.id,
    version: 1,
    result: {
      core: {
        key_message: 'Trong hôn nhân hiện đại, người phụ nữ xứng đáng được tôn trọng ngay từ bữa cơm gia đình.',
        content_genre: 'short_film_drama',
        script_mode: 'dialogue_screenplay',
        story_beats: [
          'Cảnh 1: Phong quát vợ không được ngồi chung mâm khi có khách.',
          'Cảnh 2: Mai cố nén nước mắt đứng dậy, đặt đũa xuống bàn.',
          'Cảnh 3: Bà Hạnh bênh con trai, buông lời coi thường con dâu.',
          'Cảnh 4: Mai xách túi rời đi và tuyên bố ra ở riêng.'
        ],
        evidence: ['Mâm cơm gia đình bị chia làm hai', 'Mai đặt đũa xuống bàn']
      },
      platform: {
        hooks: [
          'Chồng không cho vợ ngồi chung mâm vì đàn ông mâm trên đàn bà mâm dưới...',
          'Chỉ vì một bữa cơm gia đình mà Mai quyết định không im lặng nữa!'
        ],
        script: {
          hook: 'Bữa cơm đông đủ nhưng Phong nhất quyết bắt vợ xuống bếp ăn riêng.',
          problem: 'Phong mang tư tưởng gia trưởng, nói đàn ông mâm trên, đàn bà mâm dưới.',
          main: 'Mai nhẫn nhịn trước mặt khách rồi đứng dậy nói thẳng quan điểm.',
          climax: 'Phong đập bàn quát lớn khiến Mai lặng lẽ đặt đũa, xách túi bước ra cửa.',
          cta: 'Gặp cảnh bị chồng quát đuổi xuống bếp ngay giữa bữa cơm như vậy. Mọi người thấy Mai bỏ đi có đúng không?'
        },
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_02',
            speaker_name: 'Phong',
            emotion_tone: 'Quát lớn, gia trưởng',
            stage_direction: 'Đập tay xuống bàn ăn',
            line_vi: 'Em xuống bếp ăn sau đi, đàn ông mâm trên đàn bà mâm dưới!'
          },
          {
            scene_no: 2,
            speaker_code: 'CHAR_01',
            speaker_name: 'Mai',
            emotion_tone: 'Nghẹn ngào nhưng cứng rắn',
            stage_direction: 'Đặt đũa xuống bàn',
            line_vi: 'Em nấu cả mâm cơm này mà không xứng ngồi cùng chồng sao anh?'
          },
          {
            scene_no: 3,
            speaker_code: 'SILENT',
            speaker_name: 'SILENT',
            emotion_tone: 'Căng thẳng',
            stage_direction: 'Cả bàn ăn im phăng phắc',
            line_vi: ''
          },
          {
            scene_no: 4,
            speaker_code: 'CHAR_01',
            speaker_name: 'Mai',
            emotion_tone: 'Dứt khoát',
            stage_direction: 'Xách túi bước ra cửa',
            line_vi: 'Từ nay em sẽ ra ở riêng, kết thúc ở đây!'
          }
        ],
        on_screen_captions: [
          'Đàn ông mâm trên đàn bà mâm dưới và cái kết',
          'Vợ bỏ đi giữa bữa cơm'
        ],
        voiceover_clean:
          'Em xuống bếp ăn sau đi, đàn ông mâm trên đàn bà mâm dưới! Em nấu cả mâm cơm này mà không xứng ngồi cùng chồng sao anh? Từ nay em sẽ ra ở riêng, kết thúc ở đây!',
        format_id: 'reels'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const pkg = generatePackagingOffline({
    item: realItem,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: realScript,
    existingOutputs: [realScript]
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  assert.equal(pkg.metrics.validationErrorCount, 0);

  // 1. cover_text 3–7 chữ, trọn nghĩa, không kết thúc bằng từ lơ lửng
  const coverText = String(pkg.result.platform.cover_text);
  const coverWords = countWords(coverText);
  assert.ok(coverWords >= 3 && coverWords <= 7, `cover_text "${coverText}" has ${coverWords} words`);
  for (const badEnding of ['đàn bà', 'của', 'với', 'trong', 'một']) {
    assert.equal(
      coverText.toLocaleLowerCase('vi-VN').endsWith(badEnding),
      false,
      `cover_text "${coverText}" must not end with "${badEnding}"`
    );
  }
  assert.equal(coverText.includes('và cái kết'), false);
  assert.notEqual(coverText, 'Trong hôn nhân hiện đại');
  assert.equal(coverText, 'Cấm vợ ngồi chung mâm');

  // 2. hashtags chỉ từ bộ chuẩn + từ điển cụm từ tiếng Việt có nghĩa (không #mamdan, #chongngoi, #dramaphim)
  const hashtags = pkg.result.platform.hashtags_or_keywords as string[];
  assert.ok(hashtags.length >= 6 && hashtags.length <= 8, `hashtags: ${hashtags.join(' ')}`);
  assert.equal(hashtags.includes('#mamdan'), false);
  assert.equal(hashtags.includes('#chongngoi'), false);
  assert.equal(hashtags.includes('#dramaphim'), false);
  assert.ok(hashtags.includes('#reelsfacebook'));
  assert.ok(hashtags.includes('#giatruong'));
  assert.ok(hashtags.includes('#buacomgiadinh'));
  assert.ok(hashtags.includes('#vochong'));

  // 3. caption_options: không "...", không "…", không "Cao trào:", không "Bạn chọn cách nào?", không spoil Cảnh 4
  const captions = pkg.result.platform.caption_options as string[];
  assert.equal(captions.length, 3);
  for (const cap of captions) {
    assert.equal(cap.includes('...'), false, `caption contains "...": ${cap}`);
    assert.equal(cap.includes('…'), false, `caption contains "…": ${cap}`);
    assert.equal(cap.includes('Cao trào:'), false, `caption contains "Cao trào:": ${cap}`);
    assert.equal(cap.includes('Bạn chọn cách nào?'), false, `caption contains "Bạn chọn cách nào?": ${cap}`);
  }
  // Caption 2 không spoil câu tuyên bố ở Cảnh 4
  assert.equal(captions[1].includes('kết thúc ở đây'), false);
  assert.ok(captions[1].includes('Phong:') || captions[1].includes('Mai:'));

  // 4. pinned_or_first_comment: không "...", không "phía còn lại", dùng tên thật Phong/Mai, đúng 1 câu hỏi (?)
  const pinned = String(pkg.result.platform.pinned_or_first_comment);
  assert.equal(pinned.includes('...'), false, `pinned contains "...": ${pinned}`);
  assert.equal(pinned.includes('…'), false, `pinned contains "…": ${pinned}`);
  assert.equal(pinned.includes('phía còn lại'), false);
  assert.ok(pinned.includes('Phong') && pinned.includes('Mai'));
  assert.equal((pinned.match(/\?/g) || []).length, 1, `pinned should have exactly 1 question: ${pinned}`);

  // 5. rationale ngắn gọn, không cắt lửng "..."
  const rationale = String(pkg.result.platform.rationale);
  assert.equal(rationale.includes('...'), false);
  assert.ok(rationale.includes('hooks') && rationale.includes('cta'));
});

test('Patch 3 điểm: chặn bắt nhầm #mechongnangdau, khử lệch ngôi comment ghim, không lặp thoại giữa Mẫu 1 & Mẫu 2', () => {
  const scriptWithBoMeAndChong: AgentOutput = {
    ...SAMPLE_SCRIPT_OUTPUT,
    id: 'out_script_patch_3pts',
    itemId: 'item_patch_3pts',
    version: 1,
    result: {
      core: {
        key_message: 'Bố mẹ nuôi lớn nhưng chồng lại cấm đoán ngay trong chính bữa cơm gia đình.',
        content_genre: 'short_film_drama',
        script_mode: 'dialogue_screenplay',
        story_beats: [
          'Cảnh 1: Phong quát Mai không được ngồi chung mâm khi anh chồng đến chơi.',
          'Cảnh 2: Mai hỏi thẳng vì sao người nấu cơm không xứng ngồi cùng mâm.',
          'Cảnh 4: Mai xách túi rời đi.'
        ],
        evidence: ['Bữa cơm bị chia làm hai']
      },
      platform: {
        hooks: [
          'Chồng không cho vợ ngồi chung mâm vì đàn ông mâm trên đàn bà mâm dưới.'
        ],
        script: {
          hook: 'Bữa cơm đông đủ nhưng Phong đuổi vợ xuống bếp.',
          problem: 'Anh chồng và bố mẹ đều ngồi trên bàn.',
          main: 'Mai đứng dậy phản kháng.',
          climax: 'Mai lặng lẽ đặt đũa xuống bàn.',
          cta: 'Mọi người thấy tôi bỏ đi như vậy có đúng không?'
        },
        dialogue_lines: [
          {
            scene_no: 1,
            speaker_code: 'CHAR_02',
            speaker_name: 'Phong',
            emotion_tone: 'Quát lớn',
            stage_direction: 'Đập tay xuống bàn',
            line_vi: 'Đàn ông mâm trên đàn bà mâm dưới, em xuống bếp ngồi đi!'
          },
          {
            scene_no: 2,
            speaker_code: 'CHAR_01',
            speaker_name: 'Mai',
            emotion_tone: 'Nghẹn ngào nhưng cứng rắn',
            stage_direction: 'Đặt đũa xuống bàn',
            line_vi: 'Em nấu cả mâm cơm này mà không xứng ngồi cùng chồng sao anh?'
          },
          {
            scene_no: 4,
            speaker_code: 'CHAR_01',
            speaker_name: 'Mai',
            emotion_tone: 'Dứt khoát',
            stage_direction: 'Xách túi bước ra cửa',
            line_vi: 'Tôi sẽ ra ở riêng, kết thúc ở đây!'
          }
        ],
        on_screen_captions: [
          'Vợ bỏ đi giữa bữa cơm',
          'Chuyện vợ chồng và định kiến mâm trên'
        ],
        voiceover_clean:
          'Bố mẹ thương con gái nhưng chồng lại nói đàn ông mâm trên đàn bà mâm dưới. Anh chồng im lặng nhìn em dâu tủi thân.',
        format_id: 'reels'
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  const pkg = generatePackagingOffline({
    item: {
      ...SAMPLE_ITEM,
      id: 'item_patch_3pts',
      topic: 'Vợ bỏ đi vì chồng gia trưởng'
    },
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: scriptWithBoMeAndChong,
    existingOutputs: [scriptWithBoMeAndChong]
  });

  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;
  assert.equal(pkg.metrics.validationErrorCount, 0);

  // 1. Có "bố mẹ" và "chồng" nhưng KHÔNG có "mẹ chồng" -> tuyệt đối KHÔNG sinh #mechongnangdau
  const hashtags = pkg.result.platform.hashtags_or_keywords as string[];
  assert.equal(hashtags.includes('#mechongnangdau'), false, `Unexpected #mechongnangdau in ${hashtags.join(' ')}`);
  assert.ok(hashtags.includes('#giadinhviet'), `Expected #giadinhviet from "anh chồng"/"em dâu" in ${hashtags.join(' ')}`);

  // 2. Không trộn ngôi thứ 3 ("Mai và Phong") với "thấy tôi" trong cùng 1 vế câu và không lặp "bỏ đi" 2 lần
  const pinned = String(pkg.result.platform.pinned_or_first_comment);
  assert.equal(pinned.includes('thấy tôi'), false, `POV clash in pinned: ${pinned}`);
  assert.ok(pinned.includes('thấy Mai bỏ đi'), `Expected protagonist name replacement in pinned: ${pinned}`);
  assert.equal((pinned.match(/bỏ đi/gi) || []).length, 1, `Should not repeat "bỏ đi": ${pinned}`);
  assert.equal((pinned.match(/\?/g) || []).length, 1);

  // 2b. Kiểm thử thêm nhánh "em"/"con" ngôi 1 -> tách dòng trích dẫn trực tiếp thay vì trộn ngôi cùng vế
  const scriptWithEmFirstPerson: AgentOutput = {
    ...scriptWithBoMeAndChong,
    id: 'out_script_patch_em',
    result: {
      ...scriptWithBoMeAndChong.result,
      platform: {
        ...scriptWithBoMeAndChong.result.platform,
        script: {
          ...(scriptWithBoMeAndChong.result.platform.script as Record<string, unknown>),
          cta: 'Mọi người thấy em xử lý như vậy có quá đáng không?'
        }
      }
    }
  };
  const pkgEm = generatePackagingOffline({
    item: { ...SAMPLE_ITEM, id: 'item_patch_3pts', topic: 'Chuyện mâm cơm' },
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: scriptWithEmFirstPerson,
    existingOutputs: [scriptWithEmFirstPerson]
  });
  assert.equal(pkgEm.ok, true);
  if (pkgEm.ok) {
    const pinnedEm = String(pkgEm.result.platform.pinned_or_first_comment);
    assert.ok(pinnedEm.includes('\n"Mọi người thấy em xử lý như vậy có quá đáng không?"'), `Expected direct-quote newline in: ${pinnedEm}`);
  }

  // 3. caption_options[1] không lặp câu thoại của Phong đã trùng hooks[0] ở caption_options[0], ưu tiên câu phản kháng của Mai
  const captions = pkg.result.platform.caption_options as string[];
  assert.equal(captions[1].includes('đàn ông mâm trên đàn bà mâm dưới'), false, `Caption 2 overlapped hook 1: ${captions[1]}`);
  assert.ok(captions[1].includes('Mai: "Em nấu cả mâm cơm này mà không xứng ngồi cùng chồng sao anh?"'), `Expected Mai pushback line in caption 2: ${captions[1]}`);

  // 4. Dù channel.profile.niche chứa "mẹ chồng nàng dâu", nếu kịch bản tập hiện tại KHÔNG có thì không được sinh #mechongnangdau và lấp đủ 8 tag trung tính
  const motherInLawChannel: Channel = {
    ...SAMPLE_CHANNEL,
    profile: {
      ...SAMPLE_CHANNEL.profile,
      niche: 'Drama gia đình, mẹ chồng nàng dâu'
    }
  };
  const pkgFromMotherInLawChannel = generatePackagingOffline({
    item: {
      ...SAMPLE_ITEM,
      id: 'item_no_mil',
      topic: 'Vợ chồng bất đồng chuyện tiền bạc'
    },
    ownerId: 'uid_test',
    channelId: motherInLawChannel.id,
    channel: motherInLawChannel,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: {
      ...scriptWithBoMeAndChong,
      id: 'out_script_no_mil',
      itemId: 'item_no_mil',
      result: {
        ...scriptWithBoMeAndChong.result,
        core: {
          ...scriptWithBoMeAndChong.result.core,
          key_message: 'Cần tôn trọng nhau trong hôn nhân.',
          story_beats: ['Hai vợ chồng trao đổi về chi tiêu.']
        },
        platform: {
          ...scriptWithBoMeAndChong.result.platform,
          hooks: ['Vợ chồng cãi nhau chỉ vì hóa đơn cuối tháng.'],
          dialogue_lines: [
            {
              scene_no: 1,
              speaker_code: 'CHAR_01',
              speaker_name: 'Mai',
              line_vi: 'Mình cần ngồi lại nói chuyện rõ ràng.'
            }
          ],
          on_screen_captions: ['Chuyện chi tiêu vợ chồng'],
          voiceover_clean: 'Mình cần ngồi lại nói chuyện rõ ràng.'
        }
      }
    },
    existingOutputs: []
  });
  assert.equal(pkgFromMotherInLawChannel.ok, true);
  if (pkgFromMotherInLawChannel.ok) {
    const tags = pkgFromMotherInLawChannel.result.platform.hashtags_or_keywords as string[];
    assert.equal(tags.includes('#mechongnangdau'), false, `Leaked from channel niche: ${tags.join(' ')}`);
    assert.equal(tags.length, 8, `Expected 8 hashtags filled with neutral tags, got: ${tags.join(' ')}`);
    assert.ok(tags.includes('#honnhan') && tags.includes('#phunu'), `Expected neutral tags in: ${tags.join(' ')}`);
  }

  // Kịch bản ít từ khóa vẫn lấp đủ 8 hashtag bằng bộ trung tính #honnhan, #phunu, #giadinh
  const pkgSparse = generatePackagingOffline({
    item: { ...SAMPLE_ITEM, id: 'item_sparse', topic: 'Một buổi chiều yên tĩnh' },
    ownerId: 'uid_test',
    channelId: motherInLawChannel.id,
    channel: motherInLawChannel,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: {
      ...scriptWithBoMeAndChong,
      id: 'out_script_sparse',
      itemId: 'item_sparse',
      result: {
        ...scriptWithBoMeAndChong.result,
        core: {
          ...scriptWithBoMeAndChong.result.core,
          key_message: 'Bình yên đến từ sự lắng nghe.',
          story_beats: ['Một cuộc trò chuyện ngắn.']
        },
        platform: {
          ...scriptWithBoMeAndChong.result.platform,
          hooks: ['Đôi khi im lặng cũng là câu trả lời.'],
          dialogue_lines: [
            { scene_no: 1, speaker_code: 'CHAR_01', speaker_name: 'Mai', line_vi: 'Mình dừng lại chút nhé.' }
          ],
          on_screen_captions: ['Một chiều lặng lẽ'],
          voiceover_clean: 'Mình dừng lại chút nhé.'
        }
      }
    },
    existingOutputs: []
  });
  assert.equal(pkgSparse.ok, true);
  if (pkgSparse.ok) {
    const sparseTags = pkgSparse.result.platform.hashtags_or_keywords as string[];
    assert.equal(sparseTags.includes('#mechongnangdau'), false);
    assert.equal(sparseTags.length, 8);
    assert.ok(sparseTags.includes('#honnhan') && sparseTags.includes('#phunu') && sparseTags.includes('#giadinh'));
  }
});

function assertNoUndefinedDeep(value: unknown, path = 'root'): void {
  assert.notEqual(value, undefined, `Found undefined at ${path}`);
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoUndefinedDeep(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assert.notEqual(v, undefined, `Found undefined key "${path}.${k}"`);
    assertNoUndefinedDeep(v, `${path}.${k}`);
  }
}

test('Lưu an toàn Bước 5 & 7b: stripUndefinedDeep, bỏ aiModelUsed null, khớp isValidOutput, bắt lỗi và timeout', async () => {
  // 1. stripUndefinedDeep loại bỏ undefined ở mọi tầng lồng nhau (object & array)
  const dirty = {
    a: 1,
    b: undefined,
    c: null,
    nested: { ok: true, drop: undefined, deep: { x: 'hi', y: undefined } },
    arr: [1, undefined, { keep: 'yes', drop: undefined }]
  };
  const cleaned = stripUndefinedDeep(dirty);
  assertNoUndefinedDeep(cleaned);
  assert.equal('b' in cleaned, false);
  assert.equal('drop' in cleaned.nested, false);
  assert.equal('y' in cleaned.nested.deep, false);
  assert.equal(cleaned.c, null);
  assert.equal(cleaned.arr.length, 2);

  // 2. Payload Bước 5 offline không có undefined, KHÔNG chứa aiModelUsed: null, và khớp allowlist isValidOutput
  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT]
  });
  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  const allowedFirestoreKeys = new Set([
    'id', 'ownerId', 'channelId', 'agentId', 'itemId',
    'version', 'status', 'inherited', 'notes', 'contextSent',
    'inputHash', 'basedOn', 'platformIdAtCreation', 'result',
    'createdAt', 'approvedAt', 'updatedAt', 'schemaVersion'
  ]);
  const builtPayload = buildOfflineWave2SavePayload(pkg.output);
  assertNoUndefinedDeep(builtPayload);
  for (const key of Object.keys(builtPayload)) {
    assert.ok(allowedFirestoreKeys.has(key), `Unexpected Firestore key "${key}"`);
  }
  const meta = builtPayload.result.core.offline_generated_meta as Record<string, unknown>;
  assert.equal('aiModelUsed' in meta, false, 'Must omit aiModelUsed when no real model string exists');
  assert.equal(builtPayload.status, 'draft');
  assert.equal(builtPayload.approvedAt, null);
  assert.ok(builtPayload.version >= 1);
  assert.ok(Boolean(builtPayload.createdAt));
  assert.ok(Boolean(builtPayload.inputHash));
  assert.ok(builtPayload.basedOn && typeof builtPayload.basedOn === 'object');
  assert.ok(Array.isArray(builtPayload.result.assumptions));
  assert.ok(Array.isArray(builtPayload.result.verify_next));
  assert.ok(Array.isArray(builtPayload.result.sources));

  // Khi có model thật sau AI Enrich thì giữ lại aiModelUsed dạng string
  const enriched = applyPackagingEnrichment({
    baseResult: pkg.result,
    enrichment: { hookVariants: ['Hook A'], captionOptions: ['c1', 'c2', 'c3'] },
    modelUsed: 'gemini-test-flash'
  });
  const enrichedPayload = buildOfflineWave2SavePayload({ ...pkg.output, result: enriched });
  assert.equal(
    (enrichedPayload.result.core.offline_generated_meta as Record<string, unknown>).aiModelUsed,
    'gemini-test-flash'
  );

  // Mock saveOutput thành công
  let savedDoc: AgentOutput | null = null;
  const okSave = await executeWave2SaveWithTimeout({
    agentId: 'packaging',
    output: pkg.output,
    saveOutput: async (doc) => {
      savedDoc = doc;
    }
  });
  assert.equal(okSave.ok, true);
  assert.ok(savedDoc !== null);
  assertNoUndefinedDeep(savedDoc);

  // 3. Khi saveOutput reject lỗi -> trả ok: false, errorMessage rõ ràng, ghi log [Step5OfflineSaveError], finally tắt isSaving
  const loggedCalls: unknown[][] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedCalls.push(args);
  };
  try {
    let isSaving = true;
    try {
      const failSave = await executeWave2SaveWithTimeout({
        agentId: 'packaging',
        output: pkg.output,
        saveOutput: async () => {
          throw new Error('permission-denied: Không có quyền ghi Firestore');
        }
      });
      assert.equal(failSave.ok, false);
      assert.ok(failSave.errorMessage?.includes('permission-denied'));
    } finally {
      isSaving = false;
    }
    assert.equal(isSaving, false);
    assert.equal(loggedCalls[0]?.[0], '[Step5OfflineSaveError]');

    // 4. Khi saveOutput treo quá timeout -> tự thoát báo lỗi timeout rõ ràng (test với 40ms) và tag Bước 7b
    const pubTimeout = await executeWave2SaveWithTimeout({
      agentId: 'post_publisher',
      output: { ...pkg.output, agentId: 'post_publisher' },
      timeoutMs: 40,
      saveOutput: () => new Promise<void>(() => {
        // cố tình treo không resolve/reject
      })
    });
    assert.equal(pubTimeout.ok, false);
    assert.ok(pubTimeout.errorMessage?.includes('Quá thời gian lưu'));
    assert.equal(loggedCalls[1]?.[0], '[Step7bOfflineSaveError]');
  } finally {
    console.error = origConsoleError;
  }
});

test('FirestoreWriteGuard & resource-exhausted: cảnh báo > 15 write/10s và dừng ngay báo đúng thông báo quota', async () => {
  resetFirestoreWriteGuardForTest();
  resetFirestoreWriteQuotaCircuitBreakerForTest();

  // 1. Nhận diện resource-exhausted ở cả 3 dạng: code trực tiếp, text tiếng Anh, và lỗi bọc JSON từ handleFirestoreError
  assert.equal(isFirestoreResourceExhaustedError({ code: 'resource-exhausted' }), true);
  assert.equal(
    isFirestoreResourceExhaustedError(new Error('Free daily write units per project per day exceeded')),
    true
  );
  assert.equal(
    isFirestoreResourceExhaustedError(
      new Error(JSON.stringify({ error: 'FirebaseError: [code=resource-exhausted]: Quota exceeded.', operationType: 'write' }))
    ),
    true
  );
  assert.equal(isFirestoreResourceExhaustedError(new Error('permission-denied')), false);

  // 2. Cảnh báo [FirestoreWriteGuard] khi > 15 lượt ghi trong 10 giây
  const warnCalls: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => warnCalls.push(args);
  try {
    const baseTs = 1_700_000_000_000;
    for (let i = 1; i <= 15; i += 1) {
      const res = trackFirestoreWriteForDevGuard('testWriter', 1, {
        nowMs: baseTs + i * 100,
        forceEnable: true
      });
      assert.equal(res.warned, false);
    }
    assert.equal(warnCalls.length, 0);

    const overflow = trackFirestoreWriteForDevGuard('burstCaller', 1, {
      nowMs: baseTs + 2000,
      forceEnable: true
    });
    assert.equal(overflow.warned, true);
    assert.equal(overflow.countInLast10s, 16);
    assert.equal(overflow.totalSessionWrites, 16);
    assert.equal(warnCalls.length, 1);
    assert.ok(String(warnCalls[0]?.[0]).includes('[FirestoreWriteGuard]'));
    assert.ok(String(warnCalls[0]?.[0]).includes('burstCaller'));

    // Sau 11 giây -> cửa sổ trượt reset
    const afterWindow = trackFirestoreWriteForDevGuard('calmCaller', 1, {
      nowMs: baseTs + 15_000,
      forceEnable: true
    });
    assert.equal(afterWindow.warned, false);
    assert.equal(afterWindow.countInLast10s, 1);
  } finally {
    console.warn = origWarn;
  }

  // 3. executeWave2SaveWithTimeout bắt resource-exhausted ngay lập tức (không chờ timeout 15s) và bật circuit breaker
  const pkg = generatePackagingOffline({
    item: SAMPLE_ITEM,
    ownerId: 'uid_test',
    channelId: SAMPLE_CHANNEL.id,
    channel: SAMPLE_CHANNEL,
    platformProfile: SAMPLE_PLATFORM,
    scriptOutput: SAMPLE_SCRIPT_OUTPUT,
    existingOutputs: [SAMPLE_SCRIPT_OUTPUT]
  });
  assert.equal(pkg.ok, true);
  if (!pkg.ok) return;

  const origError = console.error;
  console.error = () => undefined;
  try {
    const t0 = Date.now();
    const res = await executeWave2SaveWithTimeout({
      agentId: 'packaging',
      output: pkg.output,
      timeoutMs: 15_000,
      saveOutput: async () => {
        const err = new Error('Free daily write units per project per day exceeded') as Error & { code: string };
        err.code = 'resource-exhausted';
        throw err;
      }
    });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 1000, `Expected immediate rejection, got ${elapsed}ms`);
    assert.equal(res.ok, false);
    assert.equal(res.isQuotaExhausted, true);
    assert.equal(res.errorMessage, FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI);
    assert.equal(isFirestoreWriteQuotaExhausted(), true);
  } finally {
    console.error = origError;
    resetFirestoreWriteGuardForTest();
    resetFirestoreWriteQuotaCircuitBreakerForTest();
  }
});
