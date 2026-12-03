import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChannelScopedNoteKey,
  buildRevisionContextPayload,
  evaluateRedoNoteControlState,
  resolveContextPreviewDecision,
  resolveEffectiveRunNotes,
  resolvePreviousOutputForRevision
} from './agentRevisionHelper';
import {
  buildAgentContextXml,
  computeAgentInputHash,
  createDefaultChannelProfile
} from './contextBuilder';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import type { AgentOutput, CalendarItem, Channel } from '../types/domain';

function createMockChannel(id = 'ch_rev_1'): Channel {
  const now = '2026-12-01T00:00:00.000Z';
  return {
    id,
    ownerId: 'local',
    name: 'Kênh Test Revision',
    platformId: 'tiktok',
    channelType: 'Kênh cá nhân sáng tạo',
    status: 'active',
    profile: {
      ...createDefaultChannelProfile(),
      niche: 'Hiệu suất làm việc',
      audience: 'Nhân sự văn phòng 22-35 tuổi',
      goals90d: '30 video ngắn',
      tone: 'Gọn, thực tế',
      contentLanguage: 'Tiếng Việt'
    },
    createdAt: now,
    updatedAt: now
  };
}

function createMockOutput(overrides: Partial<AgentOutput> = {}): AgentOutput {
  const now = '2026-12-01T00:00:00.000Z';
  return {
    id: 'out_1',
    ownerId: 'local',
    channelId: 'ch_rev_1',
    agentId: 'script',
    itemId: 'item_1',
    version: 1,
    status: 'approved',
    inherited: false,
    notes: 'Ghi chú ban đầu',
    contextSent: '<task>old saved context</task>',
    result: {
      core: {
        hooks: ['Hook cũ 1', 'Hook cũ 2', 'Hook cũ 3'],
        key_message: 'Thông điệp cốt lõi cũ'
      },
      platform: {
        voiceover_clean: 'Lời đọc sạch bản v1'
      },
      assumptions: ['Giả định không nên gửi lại'],
      verify_next: ['Verify không nên gửi lại'],
      sources: [{ title: 'Nguồn tham khảo cũ', url: 'https://example.com/should-be-stripped' }]
    },
    createdAt: now,
    approvedAt: now,
    ...overrides
  };
}

test('R1: buildRevisionContextPayload omits revision blocks when notes are blank, and attaches compact previous_version_snapshot when revising', () => {
  const emptyRes = buildRevisionContextPayload({
    notes: '   ',
    previousOutput: createMockOutput()
  });
  assert.equal(emptyRes.revisionRequest, null);
  assert.equal(emptyRes.previousVersionSnapshot, null);

  const firstRunRes = buildRevisionContextPayload({
    notes: 'Tập trung người mới bắt đầu',
    previousOutput: null
  });
  assert.ok(firstRunRes.revisionRequest);
  assert.equal(firstRunRes.revisionRequest.user_notes, 'Tập trung người mới bắt đầu');
  assert.equal(firstRunRes.revisionRequest.base_version, undefined);
  assert.equal(firstRunRes.previousVersionSnapshot, null);

  const redoRes = buildRevisionContextPayload({
    notes: 'Giữ nguyên cấu trúc, chỉ sửa Hook số 1 mạnh hơn',
    previousOutput: createMockOutput({ version: 2 })
  });
  assert.ok(redoRes.revisionRequest);
  assert.equal(redoRes.revisionRequest.base_version, 2);
  assert.ok(redoRes.revisionRequest.instruction.includes('v2'));
  assert.ok(redoRes.previousVersionSnapshot);
  assert.equal(redoRes.previousVersionSnapshot.base_version, 2);
  assert.equal(redoRes.previousVersionSnapshot.previous_notes, 'Ghi chú ban đầu');
  const serialized = JSON.stringify(redoRes.previousVersionSnapshot);
  assert.ok(serialized.includes('Hook cũ 1'));
  assert.ok(!serialized.includes('should-be-stripped'));
  assert.ok(!serialized.includes('Giả định không nên gửi lại'));
});

test('R2: buildRevisionContextPayload caps oversized previous outputs safely', () => {
  const hugeOutput = createMockOutput({
    version: 3,
    result: {
      core: {
        long_text: 'A'.repeat(20000),
        many_items: Array.from({ length: 40 }, (_, i) => `Dòng nội dung số ${i}: ${'B'.repeat(400)}`)
      },
      platform: {
        extra: 'C'.repeat(15000)
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const res = buildRevisionContextPayload({
    notes: 'Rút gọn lại còn 30 giây',
    previousOutput: hugeOutput,
    maxSnapshotChars: 4000
  });
  assert.ok(res.previousVersionSnapshot);
  assert.equal(res.previousVersionSnapshot.truncated, true);
  assert.ok(JSON.stringify(res.previousVersionSnapshot).length <= 6500);
});

test('R3: buildAgentContextXml places revision_request & previous_version_snapshot inside <task> and keeps canonicalPrefix byte-identical', () => {
  const plat = getPresetPlatformProfiles('local').find((p) => p.id === 'tiktok')!;
  const ch = createMockChannel();
  const approvedStrategy = createMockOutput({
    id: 'out_strat',
    agentId: 'strategy',
    itemId: null,
    version: 1,
    result: {
      core: {
        positioning: 'Chuyên gia hiệu suất',
        pillars: [{ name: 'Buổi sáng', ratio: 100, description: 'Thói quen đầu ngày' }]
      },
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const item: CalendarItem = {
    id: 'item_1',
    ownerId: 'local',
    channelId: ch.id,
    day: 1,
    topic: '3 thói quen buổi sáng',
    formatId: 'short_vertical',
    goal: 'Lưu video',
    pillar: 'Buổi sáng',
    origin: 'planner',
    status: 'in_progress',
    publishedAt: null,
    publishedUrl: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z'
  };
  const prevScriptV1 = createMockOutput({ version: 1, itemId: item.id, agentId: 'script' });

  const cleanRun = buildAgentContextXml({
    agentId: 'script',
    channel: ch,
    platformProfile: plat,
    approvedOutputs: [approvedStrategy],
    itemId: item.id,
    calendarItem: item,
    notes: ''
  });

  const redoRun = buildAgentContextXml({
    agentId: 'script',
    channel: ch,
    platformProfile: plat,
    approvedOutputs: [approvedStrategy],
    itemId: item.id,
    calendarItem: item,
    notes: 'Sửa hook số 1 theo kiểu đặt câu hỏi gây tò mò',
    previousOutput: prevScriptV1
  });

  // Implicit cache prefix before <task> stays 100% byte-identical!
  assert.equal(cleanRun.canonicalPrefix, redoRun.canonicalPrefix);
  const idxClean = cleanRun.contextXml.indexOf('<task>');
  const idxRedo = redoRun.contextXml.indexOf('<task>');
  assert.equal(cleanRun.contextXml.slice(0, idxClean), redoRun.contextXml.slice(0, idxRedo));

  const taskSlice = redoRun.contextXml.slice(idxRedo);
  assert.ok(taskSlice.includes('revision_request'));
  assert.ok(taskSlice.includes('Sửa hook số 1 theo kiểu đặt câu hỏi gây tò mò'));
  assert.ok(taskSlice.includes('previous_version_snapshot'));
  assert.ok(taskSlice.includes('Hook cũ 1'));

  // Distinct inputHash when revising v2 vs v1 with the same note
  const prevScriptV2 = createMockOutput({
    id: 'out_2',
    version: 2,
    itemId: item.id,
    agentId: 'script',
    result: {
      core: { hooks: ['Hook v2 mới hơn'] },
      platform: { voiceover_clean: 'Lời đọc v2' },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const redoFromV2 = buildAgentContextXml({
    agentId: 'script',
    channel: ch,
    platformProfile: plat,
    approvedOutputs: [approvedStrategy],
    itemId: item.id,
    calendarItem: item,
    notes: 'Sửa hook số 1 theo kiểu đặt câu hỏi gây tò mò',
    previousOutput: prevScriptV2
  });
  const hash1 = computeAgentInputHash({
    agentId: 'script',
    model: 'MODEL_PRO',
    thinkingLevel: 'low',
    temperature: 0.7,
    canonicalContext: redoRun.contextXml,
    notes: 'Sửa hook số 1 theo kiểu đặt câu hỏi gây tò mò'
  });
  const hash2 = computeAgentInputHash({
    agentId: 'script',
    model: 'MODEL_PRO',
    thinkingLevel: 'low',
    temperature: 0.7,
    canonicalContext: redoFromV2.contextXml,
    notes: 'Sửa hook số 1 theo kiểu đặt câu hỏi gây tò mò'
  });
  assert.notEqual(hash1, hash2);
});

test('R4: Channel-scoped keys, hidden note suppression, live context preview decision, and locked control evaluation', () => {
  assert.notEqual(
    buildChannelScopedNoteKey('ch_A', 'research'),
    buildChannelScopedNoteKey('ch_B', 'research')
  );
  assert.notEqual(
    buildChannelScopedNoteKey('ch_A', 'script', 'item_1'),
    buildChannelScopedNoteKey('ch_A', 'script', 'item_2')
  );

  // Hidden stale note must NOT leak when redo box is closed on a step with existing versions
  assert.equal(
    resolveEffectiveRunNotes({
      isRedoBoxVisible: false,
      isInitialRun: false,
      draftNotes: 'Ghi chú cũ ẩn'
    }),
    ''
  );
  assert.equal(
    resolveEffectiveRunNotes({
      isRedoBoxVisible: true,
      isInitialRun: false,
      draftNotes: '  Ghi chú mới  '
    }),
    'Ghi chú mới'
  );
  assert.equal(
    resolveEffectiveRunNotes({
      isRedoBoxVisible: false,
      isInitialRun: true,
      draftNotes: 'Yêu cầu lần chạy đầu'
    }),
    'Yêu cầu lần chạy đầu'
  );

  // Context preview switches to live_next_run whenever user has active redo note
  const existingOut = createMockOutput({ version: 2 });
  const liveDecision = resolveContextPreviewDecision({
    isRedoBoxVisible: true,
    isInitialRun: false,
    draftNotes: 'Đổi CTA sang bình luận',
    displayedOutput: existingOut
  });
  assert.equal(liveDecision.mode, 'live_next_run');
  assert.equal(liveDecision.effectiveNotes, 'Đổi CTA sang bình luận');
  assert.equal(liveDecision.baseOutputForRevision?.version, 2);

  const savedDecision = resolveContextPreviewDecision({
    isRedoBoxVisible: false,
    isInitialRun: false,
    draftNotes: 'Ghi chú ẩn không mở',
    displayedOutput: existingOut
  });
  assert.equal(savedDecision.mode, 'saved_output');
  assert.equal(savedDecision.effectiveNotes, 'Ghi chú ban đầu');

  // Previous output resolution picks preferredVersion first, then latest
  const v1 = createMockOutput({ id: 'o1', version: 1 });
  const v2 = createMockOutput({ id: 'o2', version: 2 });
  assert.equal(
    resolvePreviousOutputForRevision({
      outputs: [v1, v2],
      channelId: 'ch_rev_1',
      agentId: 'script',
      itemId: 'item_1',
      preferredVersion: 1
    })?.version,
    1
  );
  assert.equal(
    resolvePreviousOutputForRevision({
      outputs: [v1, v2],
      channelId: 'ch_rev_1',
      agentId: 'script',
      itemId: 'item_1'
    })?.version,
    2
  );

  // Locked / video-blocked control state
  const locked = evaluateRedoNoteControlState({
    hasVersions: true,
    lockAllowed: false,
    lockReason: 'Cần duyệt Bước 4 trước',
    isRunning: false
  });
  assert.equal(locked.canToggleRedo, false);
  assert.equal(locked.canSubmitRedo, false);
  assert.equal(locked.disabledReasonVi, 'Cần duyệt Bước 4 trước');

  const videoBlocked = evaluateRedoNoteControlState({
    hasVersions: true,
    lockAllowed: true,
    isRunning: false,
    isVideoBlocked: true,
    videoBlockedReason: 'Bài ảnh không dùng Video'
  });
  assert.equal(videoBlocked.canToggleRedo, false);
  assert.equal(videoBlocked.canSubmitRedo, false);
});
