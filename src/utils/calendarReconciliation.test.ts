import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentOutput, CalendarItem } from '../types/domain';
import {
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary
} from '../lib/data/schemas';
import {
  computeCalendarPaginationState,
  computeDrawerNavigationState,
  computeDrawerTransitionClasses,
  deduplicateChannelCalendarItems,
  detectCalendarItemConflicts,
  DRAWER_TRANSITION_DURATION_MS,
  findEmptyCalendarDays,
  findObsoleteItemOutputsForPlannerSync,
  reconcileCalendarItemsWithPlannerOutput,
  reorderCalendarItemsByDragDrop,
  selectAutoBackfillPlannerOutput,
  shiftIsoDateByDays
} from './contextBuilder';

function createMockCalendarItem(overrides: Partial<CalendarItem> & { id: string; day: number }): CalendarItem {
  return {
    ownerId: 'uid_test_owner',
    channelId: 'ch_test_main',
    formatId: 'tiktok_short_60s',
    pillar: 'Tư duy AI',
    topic: `Chủ đề mẫu cho ${overrides.id}`,
    goal: 'tiếp cận',
    status: 'idea',
    publishedAt: `2026-11-${String(overrides.day).padStart(2, '0')}T09:30:00.000Z`,
    publishedUrl: null,
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
    origin: 'planner',
    ...overrides
  };
}

test('shiftIsoDateByDays shifts publication dates forward and backward accurately while preserving time-of-day', () => {
  // Dịch tiến 5 ngày trong cùng tháng
  assert.equal(
    shiftIsoDateByDays('2026-11-02T14:15:30.000Z', 5),
    '2026-11-07T14:15:30.000Z'
  );

  // Dịch lùi 4 ngày
  assert.equal(
    shiftIsoDateByDays('2026-11-10T08:45:00.000Z', -4),
    '2026-11-06T08:45:00.000Z'
  );

  // Dịch qua ranh giới tháng (30/11 + 3 ngày -> 03/12)
  assert.equal(
    shiftIsoDateByDays('2026-11-30T19:00:00.000Z', 3),
    '2026-12-03T19:00:00.000Z'
  );

  // Giữ nguyên khi deltaDays = 0 hoặc giá trị rỗng/null
  assert.equal(
    shiftIsoDateByDays('2026-11-15T12:00:00.000Z', 0),
    '2026-11-15T12:00:00.000Z'
  );
  assert.equal(shiftIsoDateByDays(null, 5), null);
  assert.equal(shiftIsoDateByDays(undefined, 5), null);
  assert.equal(shiftIsoDateByDays('invalid-date', 3), 'invalid-date');
});

test('reorderCalendarItemsByDragDrop moves an item to an empty targetDay and shifts publishedAt accordingly', () => {
  const itemDay2 = createMockCalendarItem({
    id: 'item_ch_test_main_d2',
    day: 2,
    topic: 'Bí quyết tối ưu tiêu đề video ngắn',
    publishedAt: '2026-11-02T10:15:00.000Z'
  });
  const itemDay6 = createMockCalendarItem({
    id: 'item_ch_test_main_d6',
    day: 6,
    topic: 'Cách đọc chỉ số giữ chân người xem 30 giây đầu',
    publishedAt: '2026-11-06T16:00:00.000Z'
  });

  const nowIso = '2026-11-08T12:00:00.000Z';
  const result = reorderCalendarItemsByDragDrop({
    items: [itemDay2, itemDay6],
    sourceItemId: itemDay2.id,
    targetDay: 9,
    nowIso
  });

  assert.equal(result.changed, true);
  assert.equal(result.fromDay, 2);
  assert.equal(result.toDay, 9);
  assert.equal(result.targetItem, null);
  assert.equal(result.modifiedItems.length, 1);

  const movedItem = result.modifiedItems[0];
  assert.equal(movedItem.id, itemDay2.id);
  assert.equal(movedItem.day, 9);
  // Ngày 2 -> Ngày 9 (+7 ngày): 2026-11-02T10:15:00.000Z -> 2026-11-09T10:15:00.000Z
  assert.equal(movedItem.publishedAt, '2026-11-09T10:15:00.000Z');
  assert.equal(movedItem.updatedAt, nowIso);

  // Danh sách kết quả đã được sắp xếp lại theo thứ tự ngày tăng dần (Ngày 6 đứng trước Ngày 9)
  assert.deepEqual(
    result.items.map((i) => ({ id: i.id, day: i.day })),
    [
      { id: itemDay6.id, day: 6 },
      { id: itemDay2.id, day: 9 }
    ]
  );

  // Kiểm tra tập ngày trống cập nhật chính xác (Ngày 2 trở thành trống, Ngày 9 hết trống)
  const emptyDaysAfter = findEmptyCalendarDays(result.items, 10);
  assert.equal(emptyDaysAfter.includes(2), true);
  assert.equal(emptyDaysAfter.includes(9), false);
});

test('reorderCalendarItemsByDragDrop swaps two items between different days and updates both publication dates', () => {
  const itemDay1 = createMockCalendarItem({
    id: 'item_ch_test_main_d1',
    day: 1,
    topic: 'Mở đầu chuỗi video xây kênh từ con số 0',
    publishedAt: '2026-11-01T08:00:00.000Z'
  });
  const itemDay5 = createMockCalendarItem({
    id: 'item_ch_test_main_d5',
    day: 5,
    topic: 'Tổng kết bài học chuyển đổi khách hàng tuần đầu',
    publishedAt: '2026-11-05T20:30:00.000Z'
  });

  const nowIso = '2026-11-08T15:00:00.000Z';
  const swapByItemResult = reorderCalendarItemsByDragDrop({
    items: [itemDay1, itemDay5],
    sourceItemId: itemDay1.id,
    targetItemId: itemDay5.id,
    mode: 'swap',
    nowIso
  });

  assert.equal(swapByItemResult.changed, true);
  assert.equal(swapByItemResult.fromDay, 1);
  assert.equal(swapByItemResult.toDay, 5);
  assert.equal(swapByItemResult.modifiedItems.length, 2);

  const updatedFromDay1 = swapByItemResult.modifiedItems.find((i) => i.id === itemDay1.id)!;
  const updatedFromDay5 = swapByItemResult.modifiedItems.find((i) => i.id === itemDay5.id)!;

  // Mục Ngày 1 chuyển sang Ngày 5 (+4 ngày, giữ nguyên khung 08:00:00.000Z)
  assert.equal(updatedFromDay1.day, 5);
  assert.equal(updatedFromDay1.publishedAt, '2026-11-05T08:00:00.000Z');
  assert.equal(updatedFromDay1.updatedAt, nowIso);

  // Mục Ngày 5 chuyển về Ngày 1 (-4 ngày, giữ nguyên khung 20:30:00.000Z)
  assert.equal(updatedFromDay5.day, 1);
  assert.equal(updatedFromDay5.publishedAt, '2026-11-01T20:30:00.000Z');
  assert.equal(updatedFromDay5.updatedAt, nowIso);

  // Thả trực tiếp vào ô targetDay = 1 trên Lưới 30 ngày (đang có updatedFromDay5 chiếm giữ) ở chế độ swap
  const swapByDaySlotResult = reorderCalendarItemsByDragDrop({
    items: swapByItemResult.items,
    sourceItemId: updatedFromDay1.id,
    targetDay: 1,
    mode: 'swap',
    nowIso: '2026-11-08T16:00:00.000Z'
  });

  assert.equal(swapByDaySlotResult.changed, true);
  assert.equal(swapByDaySlotResult.modifiedItems.length, 2);
  const restoredDay1 = swapByDaySlotResult.items.find((i) => i.id === itemDay1.id)!;
  const restoredDay5 = swapByDaySlotResult.items.find((i) => i.id === itemDay5.id)!;
  assert.equal(restoredDay1.day, 1);
  assert.equal(restoredDay1.publishedAt, '2026-11-01T08:00:00.000Z');
  assert.equal(restoredDay5.day, 5);
  assert.equal(restoredDay5.publishedAt, '2026-11-05T20:30:00.000Z');
});

test('reorderCalendarItemsByDragDrop supports mode="move" onto an occupied day and same-day priority reordering', () => {
  const itemDay3 = createMockCalendarItem({
    id: 'item_ch_test_main_d3',
    day: 3,
    topic: 'Hướng dẫn dựng clip bằng điện thoại',
    publishedAt: '2026-11-03T09:00:00.000Z',
    createdAt: '2026-11-01T08:00:00.000Z'
  });
  const itemDay7 = createMockCalendarItem({
    id: 'item_ch_test_main_d7',
    day: 7,
    topic: 'Checklist kiểm tra âm thanh trước khi quay',
    publishedAt: '2026-11-07T11:00:00.000Z',
    createdAt: '2026-11-01T09:00:00.000Z'
  });

  // 1. Chế độ 'move' gộp mục Ngày 7 vào cùng Ngày 3 mà không đẩy mục Ngày 3 đi
  const moveResult = reorderCalendarItemsByDragDrop({
    items: [itemDay3, itemDay7],
    sourceItemId: itemDay7.id,
    targetItemId: itemDay3.id,
    mode: 'move',
    nowIso: '2026-11-08T17:00:00.000Z'
  });

  assert.equal(moveResult.changed, true);
  assert.equal(moveResult.modifiedItems.length, 1);
  assert.equal(moveResult.sourceItem?.id, itemDay7.id);
  assert.equal(moveResult.sourceItem?.day, 3);
  assert.equal(moveResult.sourceItem?.publishedAt, '2026-11-03T11:00:00.000Z');
  // Mục đích vẫn đứng ở Ngày 3
  const unchangedTarget = moveResult.items.find((i) => i.id === itemDay3.id)!;
  assert.equal(unchangedTarget.day, 3);
  assert.equal(unchangedTarget.publishedAt, '2026-11-03T09:00:00.000Z');

  // Vì cả 2 mục giờ cùng ở Ngày 3 và cách nhau 2 giờ (< 12 giờ), bộ phát hiện xung đột phải gắn cờ close_publish_time
  const conflicts = detectCalendarItemConflicts(moveResult.items);
  assert.equal(conflicts.get(itemDay3.id)?.hasClosePublishTime, true);
  assert.equal(conflicts.get(itemDay7.id)?.hasClosePublishTime, true);

  // 2. Kéo mục thứ hai (itemDay7) thả lên mục thứ nhất (itemDay3) trong cùng Ngày 3 để đảo thứ tự hiển thị
  const sameDayReorder = reorderCalendarItemsByDragDrop({
    items: moveResult.items,
    sourceItemId: itemDay7.id,
    targetItemId: itemDay3.id,
    mode: 'swap',
    nowIso: '2026-11-08T17:05:00.000Z'
  });

  assert.equal(sameDayReorder.changed, true);
  assert.equal(sameDayReorder.fromDay, 3);
  assert.equal(sameDayReorder.toDay, 3);
  assert.equal(sameDayReorder.modifiedItems.length, 2);
  // Thứ tự trong danh sách: itemDay7 đứng trước itemDay3 nhưng cả 2 vẫn giữ nguyên day = 3 và publishedAt
  assert.equal(sameDayReorder.items[0].id, itemDay7.id);
  assert.equal(sameDayReorder.items[1].id, itemDay3.id);
  assert.equal(sameDayReorder.items[0].publishedAt, '2026-11-03T11:00:00.000Z');
  assert.equal(sameDayReorder.items[1].publishedAt, '2026-11-03T09:00:00.000Z');
});

test('reconcileCalendarItemsWithPlannerOutput and deduplicateChannelCalendarItems preserve dragged days and shifted publication dates', () => {
  const channelId = 'ch_test_main';
  const ownerId = 'uid_test_owner';

  const origDay1 = createMockCalendarItem({
    id: `item_${channelId}_d1`,
    channelId,
    ownerId,
    day: 1,
    topic: 'Ý tưởng gốc ngày 1 từ Planner',
    publishedAt: '2026-11-01T09:00:00.000Z'
  });
  const origDay2 = createMockCalendarItem({
    id: `item_${channelId}_d2`,
    channelId,
    ownerId,
    day: 2,
    topic: 'Ý tưởng gốc ngày 2 từ Planner',
    publishedAt: '2026-11-02T15:00:00.000Z'
  });

  // Người dùng kéo mục Ngày 1 sang Ngày 10, và hoán đổi mục Ngày 2 sang Ngày 4
  const step1 = reorderCalendarItemsByDragDrop({
    items: [origDay1, origDay2],
    sourceItemId: origDay1.id,
    targetDay: 10
  });
  const step2 = reorderCalendarItemsByDragDrop({
    items: step1.items,
    sourceItemId: origDay2.id,
    targetDay: 4
  });

  // Kiểm tra deduplicateChannelCalendarItems không gộp sai hoặc làm mất ngày mới
  const deduped = deduplicateChannelCalendarItems(step2.items);
  assert.equal(deduped.items.length, 2);
  assert.equal(deduped.items.find((i) => i.id === origDay1.id)?.day, 10);
  assert.equal(deduped.items.find((i) => i.id === origDay2.id)?.day, 4);

  // Kiểm tra reconcileCalendarItemsWithPlannerOutput bảo toàn cả ngày mới (10 và 4) lẫn publishedAt đã dịch chuyển
  const reconciled = reconcileCalendarItemsWithPlannerOutput({
    ownerId,
    channelId,
    existingItems: step2.items,
    plannerOutput: {
      createdAt: '2026-11-01T07:00:00.000Z',
      approvedAt: '2026-11-01T07:10:00.000Z',
      platformIdAtCreation: 'tiktok',
      result: {
        core: {
          pillars: ['Tư duy AI'],
          ideas: [
            { id: 'idea_1', pillar: 'Tư duy AI', idea: 'Ý tưởng gốc ngày 1 từ Planner', goal: 'tiếp cận' },
            { id: 'idea_2', pillar: 'Tư duy AI', idea: 'Ý tưởng gốc ngày 2 từ Planner', goal: 'giữ chân' }
          ],
          reuse_plan: {}
        },
        platform: {
          calendar: [
            { day: 1, idea_id: 'idea_1', format_id: 'tiktok_short_60s', topic: 'Ý tưởng gốc ngày 1 từ Planner' },
            { day: 2, idea_id: 'idea_2', format_id: 'tiktok_short_60s', topic: 'Ý tưởng gốc ngày 2 từ Planner' }
          ]
        },
        assumptions: [],
        verify_next: [],
        sources: []
      }
    }
  });

  const recItem1 = reconciled.items.find((i) => i.id === origDay1.id)!;
  const recItem2 = reconciled.items.find((i) => i.id === origDay2.id)!;
  assert.equal(recItem1.day, 10);
  assert.equal(recItem1.publishedAt, '2026-11-10T09:00:00.000Z');
  assert.equal(recItem2.day, 4);
  assert.equal(recItem2.publishedAt, '2026-11-04T15:00:00.000Z');
});

test('reorderCalendarItemsByDragDrop handles no-op and cross-channel edge cases safely', () => {
  const itemA = createMockCalendarItem({
    id: 'item_ch_a_d1',
    channelId: 'ch_a',
    day: 1
  });
  const itemOtherChannel = createMockCalendarItem({
    id: 'item_ch_b_d4',
    channelId: 'ch_b',
    day: 4
  });

  // Thả lên chính nó -> changed = false
  const selfDrop = reorderCalendarItemsByDragDrop({
    items: [itemA],
    sourceItemId: itemA.id,
    targetItemId: itemA.id
  });
  assert.equal(selfDrop.changed, false);
  assert.equal(selfDrop.modifiedItems.length, 0);

  // Thả lên cùng ngày hiện tại (targetDay === fromDay) -> changed = false
  const sameDaySlotDrop = reorderCalendarItemsByDragDrop({
    items: [itemA],
    sourceItemId: itemA.id,
    targetDay: 1
  });
  assert.equal(sameDaySlotDrop.changed, false);
  assert.equal(sameDaySlotDrop.modifiedItems.length, 0);

  // Thả lên mục thuộc kênh khác -> từ chối hoán đổi chéo kênh
  const crossChannelDrop = reorderCalendarItemsByDragDrop({
    items: [itemA, itemOtherChannel],
    sourceItemId: itemA.id,
    targetItemId: itemOtherChannel.id
  });
  assert.equal(crossChannelDrop.changed, false);
  assert.equal(crossChannelDrop.modifiedItems.length, 0);
});

test('computeCalendarPaginationState and computeDrawerNavigationState handle 7/10/30 row pagination and cross-page drawer navigation', () => {
  const items = Array.from({ length: 15 }, (_, idx) =>
    createMockCalendarItem({
      id: `item_ch_test_main_d${idx + 1}`,
      day: idx + 1,
      topic: `Chủ đề ngày ${idx + 1}`
    })
  );

  // 1. Phân trang 7 dòng/trang với 15 mục -> 3 trang (7 + 7 + 1)
  const page1 = computeCalendarPaginationState({
    items,
    pageSize: 7,
    currentPage: 1
  });
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.safeCurrentPage, 1);
  assert.equal(page1.paginatedItems.length, 7);
  assert.equal(page1.paginatedItems[6].day, 7);

  // Vượt quá totalPages -> kẹp an toàn về trang 3
  const clampedPage = computeCalendarPaginationState({
    items,
    pageSize: 7,
    currentPage: 99
  });
  assert.equal(clampedPage.safeCurrentPage, 3);
  assert.equal(clampedPage.paginatedItems.length, 1);
  assert.equal(clampedPage.paginatedItems[0].day, 15);

  // 2. Mặc định khi chưa chọn mục lịch và isDrawerOpen = false -> activeItem = null
  const closedState = computeDrawerNavigationState({
    channelItems: items,
    filteredItems: items,
    paginatedItems: page1.paginatedItems,
    selectedItemId: null,
    isDrawerOpen: false,
    pageSize: 7
  });
  assert.equal(closedState.activeItem, null);

  // 3. Khi người dùng đang mở mục Ngày 7 (cuối trang 1 ở chế độ 7 dòng/trang)
  const navAtDay7 = computeDrawerNavigationState({
    channelItems: items,
    filteredItems: items,
    paginatedItems: page1.paginatedItems,
    selectedItemId: 'item_ch_test_main_d7',
    isDrawerOpen: true,
    pageSize: 7
  });
  assert.equal(navAtDay7.activeItem?.day, 7);
  assert.equal(navAtDay7.positionLabel, '7/15');
  assert.equal(navAtDay7.prevItem?.day, 6);
  assert.equal(navAtDay7.nextItem?.day, 8);
  // Bấm "Ngày tiếp" sang Ngày 8 -> tự động đồng bộ sang Trang 2
  assert.equal(navAtDay7.targetPageForItem(navAtDay7.nextItem), 2);
  // Bấm "Ngày trước" về Ngày 6 -> giữ ở Trang 1
  assert.equal(navAtDay7.targetPageForItem(navAtDay7.prevItem), 1);
});

test('computeDrawerTransitionClasses generates smooth slide-in/slide-out transform and width classes', () => {
  assert.equal(DRAWER_TRANSITION_DURATION_MS, 180);

  const enteringOrClosing = computeDrawerTransitionClasses({
    isEntered: false,
    isExpanded: false
  });
  assert.equal(enteringOrClosing.drawerState, 'closing');
  assert.ok(enteringOrClosing.panelClassName.includes('translate-x-full'));
  assert.ok(enteringOrClosing.panelClassName.includes('opacity-0'));
  assert.ok(enteringOrClosing.panelClassName.includes('lg:max-w-[760px]'));
  assert.ok(enteringOrClosing.backdropClassName.includes('opacity-0'));

  const enteredStandard = computeDrawerTransitionClasses({
    isEntered: true,
    isExpanded: false
  });
  assert.equal(enteredStandard.drawerState, 'open');
  assert.ok(enteredStandard.panelClassName.includes('translate-x-0'));
  assert.ok(enteredStandard.panelClassName.includes('opacity-100'));
  assert.ok(enteredStandard.panelClassName.includes('lg:max-w-[760px]'));
  assert.ok(enteredStandard.backdropClassName.includes('opacity-100'));

  const enteredExpanded = computeDrawerTransitionClasses({
    isEntered: true,
    isExpanded: true
  });
  assert.equal(enteredExpanded.drawerState, 'open');
  assert.ok(enteredExpanded.panelClassName.includes('translate-x-0'));
  assert.ok(enteredExpanded.panelClassName.includes('xl:max-w-[1220px]'));
});

test('reconcileCalendarItemsWithPlannerOutput resets stale statuses on explicit re-plan sync while preserving manual items and same-version progress', () => {
  const channelId = 'ch_replan_1';
  const ownerId = 'uid_replan_owner';

  const existingFromV1: CalendarItem[] = [
    createMockCalendarItem({
      id: `item_${channelId}_d1_legacy`,
      channelId,
      ownerId,
      day: 1,
      topic: 'Chủ đề CŨ ngày 1 từ Planner v1',
      status: 'published',
      publishedAt: '2026-11-01T08:00:00.000Z',
      publishedUrl: 'https://example.com/old-v1-day1',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d2`,
      channelId,
      ownerId,
      day: 2,
      topic: 'Chủ đề trùng tên ngày 2',
      status: 'ready',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d3`,
      channelId,
      ownerId,
      day: 3,
      topic: 'Chủ đề MỚI ngày 3 từ Planner v2',
      status: 'in_progress'
      // cố tình không có basedOn (mô phỏng mục cũ đã đồng bộ trước khi có bản vá)
    }),
    createMockCalendarItem({
      id: 'item_manual_keep_1',
      channelId,
      ownerId,
      day: 5,
      topic: 'Mục thủ công tự tạo',
      origin: 'manual',
      status: 'in_progress'
    })
  ];

  const plannerV2: AgentOutput = {
    id: 'out_planner_v2',
    ownerId,
    channelId,
    agentId: 'planner',
    itemId: null,
    version: 2,
    status: 'approved',
    inherited: false,
    notes: 'Lập lại kế hoạch mới',
    platformIdAtCreation: 'tiktok',
    createdAt: '2026-11-24T10:00:00.000Z',
    approvedAt: '2026-11-24T10:05:00.000Z',
    result: {
      core: {
        pillars: ['Tư duy AI', 'Chiến lược mới'],
        ideas: [
          { id: 'idea_1', pillar: 'Chiến lược mới', idea: 'Chủ đề MỚI ngày 1 từ Planner v2', goal: 'tiếp cận' },
          { id: 'idea_2', pillar: 'Tư duy AI', idea: 'Chủ đề trùng tên ngày 2', goal: 'tiếp cận' },
          { id: 'idea_3', pillar: 'Chiến lược mới', idea: 'Chủ đề MỚI ngày 3 từ Planner v2', goal: 'giữ chân' }
        ],
        reuse_plan: {}
      },
      platform: {
        calendar: [
          { day: 1, idea_id: 'idea_1', format_id: 'tiktok_short_60s', topic: 'Chủ đề MỚI ngày 1 từ Planner v2' },
          { day: 2, idea_id: 'idea_2', format_id: 'tiktok_short_60s', topic: 'Chủ đề trùng tên ngày 2' },
          { day: 3, idea_id: 'idea_3', format_id: 'tiktok_short_60s', topic: 'Chủ đề MỚI ngày 3 từ Planner v2' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  // 1. Khi chủ động đồng bộ Planner v2 -> toàn bộ mục Planner cũ reset về 'idea', xóa publishedAt/publishedUrl, gắn basedOn.planner=2; mục manual giữ nguyên
  const syncedV2 = reconcileCalendarItemsWithPlannerOutput({
    existingItems: existingFromV1,
    plannerOutput: plannerV2,
    ownerId,
    channelId,
    defaultFormatId: 'tiktok_short_60s',
    availableFormatIds: ['tiktok_short_60s'],
    resetStatusOnContentChange: true
  });

  const d1 = syncedV2.items.find((i) => i.day === 1)!;
  const d2 = syncedV2.items.find((i) => i.day === 2)!;
  const d3 = syncedV2.items.find((i) => i.day === 3)!;
  const manual = syncedV2.items.find((i) => i.id === 'item_manual_keep_1')!;

  assert.equal(d1.id, `item_${channelId}_d1`);
  assert.equal(d1.topic, 'Chủ đề MỚI ngày 1 từ Planner v2');
  assert.equal(d1.status, 'idea');
  assert.equal(d1.publishedAt, null);
  assert.equal(d1.publishedUrl, null);
  assert.equal(d1.basedOn?.planner, 2);
  assert.ok(syncedV2.duplicateIdsToDelete.includes(`item_${channelId}_d1_legacy`));

  assert.equal(d2.status, 'idea');
  assert.equal(d2.basedOn?.planner, 2);

  assert.equal(d3.status, 'idea');
  assert.equal(d3.basedOn?.planner, 2);

  assert.equal(manual.status, 'in_progress');
  assert.equal(syncedV2.itemsToPersist.length, 3);

  // 2. Khi người dùng đã bắt đầu sản xuất Ngày 1 thuộc Planner v2 và bấm đồng bộ lại CÙNG Planner v2 -> bảo toàn tiến độ v2
  const progressedV2Items = syncedV2.items.map((it) =>
    it.day === 1 ? { ...it, status: 'in_progress' as const } : it
  );
  const resyncSameV2 = reconcileCalendarItemsWithPlannerOutput({
    existingItems: progressedV2Items,
    plannerOutput: plannerV2,
    ownerId,
    channelId,
    defaultFormatId: 'tiktok_short_60s',
    availableFormatIds: ['tiktok_short_60s'],
    resetStatusOnContentChange: true
  });
  assert.equal(resyncSameV2.items.find((i) => i.day === 1)?.status, 'in_progress');
  assert.equal(resyncSameV2.changed, false);

  // 3. Khi Planner v2 được duyệt, các AgentOutput cấp mục lịch từ Planner v1 (cả có basedOn lẫn legacy chỉ có createdAt) phải chuyển sang 'stale'
  const oldItemScriptWithBasedOn: AgentOutput = {
    id: 'out_script_v1',
    ownerId,
    channelId,
    agentId: 'script',
    itemId: `item_${channelId}_d1`,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    basedOn: { planner: 1 },
    platformIdAtCreation: 'tiktok',
    createdAt: '2026-11-20T08:00:00.000Z',
    approvedAt: '2026-11-20T08:10:00.000Z',
    result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] }
  };
  const oldLegacyQaWithoutBasedOn: AgentOutput = {
    id: 'out_qa_legacy',
    ownerId,
    channelId,
    agentId: 'qa',
    itemId: `item_${channelId}_d1`,
    version: 1,
    status: 'approved',
    inherited: false,
    notes: '',
    platformIdAtCreation: 'tiktok',
    createdAt: '2026-11-20T09:00:00.000Z',
    approvedAt: null,
    result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] }
  };

  const refreshedOutputs = applyReadTimeStalenessToOutputs(
    [plannerV2, oldItemScriptWithBasedOn, oldLegacyQaWithoutBasedOn],
    'tiktok'
  );
  assert.equal(refreshedOutputs.find((o) => o.id === 'out_planner_v2')?.status, 'approved');
  assert.equal(refreshedOutputs.find((o) => o.id === 'out_script_v1')?.status, 'stale');
  assert.equal(refreshedOutputs.find((o) => o.id === 'out_qa_legacy')?.status, 'stale');

  // 4. PipelineStateSummary phản ánh đúng calendarCounts sau khi đồng bộ Planner v2
  const summary = buildPipelineStateSummary({
    ownerId,
    channelId,
    platformId: 'tiktok',
    outputs: refreshedOutputs,
    items: syncedV2.items
  });
  assert.equal(summary.steps.planner?.version, 2);
  assert.equal(summary.calendarCounts.idea, 3);
  assert.equal(summary.calendarCounts.in_progress, 1); // mục manual
  assert.equal(summary.calendarCounts.ready, 0);
  assert.equal(summary.calendarCounts.published, 0);
});

test('reconcileCalendarItemsWithPlannerOutput removes old-plan days regardless of status and resets dragged old-plan items on explicit replan', () => {
  const channelId = 'ch_replan_days';
  const ownerId = 'uid_replan_days';

  // Plan v1 cũ có bài ở các ngày 1 (published), 2 (ready), 4 (in_progress), 6 (idea) + 1 bài kéo-thả từ ngày 5 sang ngày 3 + 1 mục manual ngày 8
  const existingFromV1: CalendarItem[] = [
    createMockCalendarItem({
      id: `item_${channelId}_d1`,
      channelId,
      ownerId,
      day: 1,
      topic: 'Plan v1 - Ngày 1 đã đăng',
      status: 'published',
      publishedAt: '2026-11-01T08:00:00.000Z',
      publishedUrl: 'https://example.com/v1-d1',
      contentGenre: 'tips_howto',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d2`,
      channelId,
      ownerId,
      day: 2,
      topic: 'Plan v1 - Ngày 2 đã sẵn sàng (không còn ở v2)',
      status: 'ready',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d4`,
      channelId,
      ownerId,
      day: 4,
      topic: 'Plan v1 - Ngày 4 đang sản xuất (không còn ở v2)',
      status: 'in_progress',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d5`,
      channelId,
      ownerId,
      day: 3, // đã bị kéo từ ngày 5 sang ngày 3 ở plan cũ
      topic: 'Plan v1 - Ngày 5 bị kéo sang ngày 3',
      status: 'in_progress',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: `item_${channelId}_d6`,
      channelId,
      ownerId,
      day: 6,
      topic: 'Plan v1 - Ngày 6 ý tưởng (không còn ở v2)',
      status: 'idea',
      basedOn: { planner: 1 }
    }),
    createMockCalendarItem({
      id: 'item_manual_day8',
      channelId,
      ownerId,
      day: 8,
      topic: 'Bài thêm thủ công ngày 8',
      origin: 'manual',
      status: 'in_progress'
    })
  ];

  // Plan v2 mới chỉ có bài ở Ngày 1, Ngày 3, Ngày 5 (không có Ngày 2, 4, 6)
  const plannerV2: AgentOutput = {
    id: 'out_planner_v2_days',
    ownerId,
    channelId,
    agentId: 'planner',
    itemId: null,
    version: 2,
    status: 'approved',
    inherited: false,
    notes: 'Đổi lịch sang ngày lẻ 1-3-5',
    platformIdAtCreation: 'tiktok',
    createdAt: '2026-11-25T10:00:00.000Z',
    approvedAt: '2026-11-25T10:05:00.000Z',
    result: {
      core: {
        pillars: ['Chiến lược mới'],
        ideas: [
          { id: 'idea_1', pillar: 'Chiến lược mới', idea: 'Plan v2 - Ngày 1 mới', goal: 'tiếp cận' },
          { id: 'idea_3', pillar: 'Chiến lược mới', idea: 'Plan v2 - Ngày 3 mới', goal: 'giữ chân' },
          { id: 'idea_5', pillar: 'Chiến lược mới', idea: 'Plan v2 - Ngày 5 mới', goal: 'chuyển đổi' }
        ],
        reuse_plan: {}
      },
      platform: {
        calendar: [
          { day: 1, idea_id: 'idea_1', format_id: 'tiktok_short_60s', topic: 'Plan v2 - Ngày 1 mới' },
          { day: 3, idea_id: 'idea_3', format_id: 'tiktok_short_60s', topic: 'Plan v2 - Ngày 3 mới' },
          { day: 5, idea_id: 'idea_5', format_id: 'tiktok_short_60s', topic: 'Plan v2 - Ngày 5 mới' }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  // 1. Giả lập đối soát thụ động chạy trước khi người dùng bấm Đồng bộ -> KHÔNG được đóng dấu basedOn.planner=2 để phá lần đồng bộ sau
  const passivePass = reconcileCalendarItemsWithPlannerOutput({
    existingItems: existingFromV1,
    plannerOutput: plannerV2,
    ownerId,
    channelId,
    defaultFormatId: 'tiktok_short_60s',
    availableFormatIds: ['tiktok_short_60s'],
    resetStatusOnContentChange: false
  });
  const passiveDay1 = passivePass.items.find((i) => i.id === `item_${channelId}_d1`)!;
  assert.equal(passiveDay1.basedOn?.planner, 1);

  // 2. Người dùng chủ động đồng bộ sang Planner v2 (ngay cả khi chạy sau passivePass!)
  const explicitSync = reconcileCalendarItemsWithPlannerOutput({
    existingItems: passivePass.items,
    plannerOutput: plannerV2,
    ownerId,
    channelId,
    defaultFormatId: 'tiktok_short_60s',
    availableFormatIds: ['tiktok_short_60s'],
    resetStatusOnContentChange: true
  });

  // Chỉ còn đúng 3 ngày của Plan v2 (1, 3, 5) + 1 mục manual (ngày 8)
  assert.deepEqual(
    explicitSync.items.map((i) => ({ id: i.id, day: i.day, status: i.status })),
    [
      { id: `item_${channelId}_d1`, day: 1, status: 'idea' },
      { id: `item_${channelId}_d3`, day: 3, status: 'idea' },
      { id: `item_${channelId}_d5`, day: 5, status: 'idea' },
      { id: 'item_manual_day8', day: 8, status: 'in_progress' }
    ]
  );

  // Các ngày plan cũ (2, 4, 6) đều bị loại bỏ và đưa vào duplicateIdsToDelete (bất kể status cũ là ready/in_progress/idea)
  assert.ok(explicitSync.duplicateIdsToDelete.includes(`item_${channelId}_d2`));
  assert.ok(explicitSync.duplicateIdsToDelete.includes(`item_${channelId}_d4`));
  assert.ok(!explicitSync.duplicateIdsToDelete.includes(`item_${channelId}_d1`));
  assert.ok(!explicitSync.duplicateIdsToDelete.includes(`item_${channelId}_d3`));
  assert.ok(!explicitSync.duplicateIdsToDelete.includes(`item_${channelId}_d5`));
  assert.ok(!explicitSync.duplicateIdsToDelete.includes('item_manual_day8'));

  // Ngày 1 đã xóa sạch publishedAt/publishedUrl/contentGenre cũ và gắn basedOn.planner = 2
  const syncedDay1 = explicitSync.items.find((i) => i.day === 1)!;
  assert.equal(syncedDay1.publishedAt, null);
  assert.equal(syncedDay1.publishedUrl, null);
  assert.equal(syncedDay1.contentGenre, undefined);
  assert.equal(syncedDay1.basedOn?.planner, 2);

  // Ngày 5 vốn từng bị kéo sang ngày 3 ở v1 đã quay về đúng ngày 5, không bị chồng chéo với ngày 3 mới
  const syncedDay5 = explicitSync.items.find((i) => i.id === `item_${channelId}_d5`)!;
  assert.equal(syncedDay5.day, 5);
  assert.equal(syncedDay5.topic, 'Plan v2 - Ngày 5 mới');
  assert.equal(syncedDay5.status, 'idea');
});

test('selectAutoBackfillPlannerOutput ignores unapproved drafts when channel already has calendar items', () => {
  const resultStub = {
    core: { pillars: [], ideas: [], reuse_plan: {} },
    platform: { calendar: [] },
    assumptions: [],
    verify_next: [],
    sources: []
  };
  const staleV1 = { version: 1, status: 'stale' as const, result: resultStub };
  const awaitingV2 = { version: 2, status: 'awaiting_approval' as const, result: resultStub };
  const approvedV1 = { version: 1, status: 'approved' as const, result: resultStub };

  // Khi v1 bị stale (sau khi chạy lại Strategy) và v2 đang chờ duyệt, nhưng lịch đã có mục cũ -> KHÔNG auto-backfill v2!
  assert.equal(selectAutoBackfillPlannerOutput([staleV1, awaitingV2], 10), undefined);

  // Khi lịch đang trống hoàn toàn (0 mục) -> cho phép lấy bản mới nhất để khởi tạo
  assert.equal(selectAutoBackfillPlannerOutput([staleV1, awaitingV2], 0)?.version, 2);

  // Khi có bản đã duyệt (v1) và bản mới chờ duyệt (v2) -> luôn giữ bản đã duyệt v1 cho đối soát thụ động
  assert.equal(selectAutoBackfillPlannerOutput([approvedV1, awaitingV2], 10)?.version, 1);
});

test('findObsoleteItemOutputsForPlannerSync purges old-plan item outputs (4..7b) and force-resets stuck items while keeping valid new-plan and manual outputs', () => {
  const channelId = 'ch_purge_outputs';
  const ownerId = 'uid_purge_owner';

  const plannerV2: AgentOutput = {
    id: 'out_planner_v2',
    ownerId,
    channelId,
    agentId: 'planner',
    itemId: null,
    version: 2,
    status: 'approved',
    inherited: false,
    notes: '',
    platformIdAtCreation: 'facebook',
    createdAt: '2026-11-26T11:30:00.000Z',
    approvedAt: '2026-11-26T11:35:00.000Z',
    result: {
      core: {
        pillars: ['Sóng Gió Cửa Bếp'],
        ideas: [
          {
            id: 'idea_1',
            pillar: 'Sóng Gió Cửa Bếp',
            idea: 'Mẹ chồng soi sổ đi chợ và cú lật sao kê chuyển khoản cuối tháng',
            goal: 'tiếp cận'
          },
          {
            id: 'idea_2',
            pillar: 'Sóng Gió Cửa Bếp',
            idea: 'Bữa cơm cuối tuần và câu hỏi tế nhị',
            goal: 'giữ chân'
          }
        ],
        reuse_plan: {}
      },
      platform: {
        calendar: [
          {
            day: 1,
            idea_id: 'idea_1',
            format_id: 'reels',
            topic: 'Mẹ chồng soi sổ đi chợ và cú lật sao kê chuyển khoản cuối tháng'
          },
          {
            day: 2,
            idea_id: 'idea_2',
            format_id: 'reels',
            topic: 'Bữa cơm cuối tuần và câu hỏi tế nhị'
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }
  };

  // Mô phỏng đúng ảnh chụp màn hình: Ngày 1 đã mang chủ đề v2 và basedOn.planner=2,
  // nhưng vẫn kẹt status='in_progress', contentGenre='short_film_drama' và hàng loạt output cũ (Script v1..v5, Packaging, 6a)
  const stuckDay1 = createMockCalendarItem({
    id: `item_${channelId}_d1`,
    channelId,
    ownerId,
    day: 1,
    formatId: 'reels',
    pillar: 'Sóng Gió Cửa Bếp',
    topic: 'Mẹ chồng soi sổ đi chợ và cú lật sao kê chuyển khoản cuối tháng',
    goal: 'tiếp cận',
    status: 'in_progress',
    contentGenre: 'short_film_drama',
    basedOn: { planner: 2 }
  });
  const validV2Day2 = createMockCalendarItem({
    id: `item_${channelId}_d2`,
    channelId,
    ownerId,
    day: 2,
    formatId: 'reels',
    pillar: 'Sóng Gió Cửa Bếp',
    topic: 'Bữa cơm cuối tuần và câu hỏi tế nhị',
    goal: 'giữ chân',
    status: 'in_progress',
    basedOn: { planner: 2 }
  });
  const manualDay8 = createMockCalendarItem({
    id: 'item_manual_keep_d8',
    channelId,
    ownerId,
    day: 8,
    topic: 'Bài thủ công giữ nguyên',
    origin: 'manual',
    status: 'in_progress'
  });

  const makeItemOut = (
    overrides: Partial<AgentOutput> & { id: string; itemId: string; agentId: AgentOutput['agentId'] }
  ): AgentOutput => ({
    ownerId,
    channelId,
    version: 1,
    status: 'draft',
    inherited: false,
    notes: '',
    platformIdAtCreation: 'facebook',
    createdAt: '2026-11-26T10:55:00.000Z',
    approvedAt: null,
    result: { core: {}, platform: {}, assumptions: [], verify_next: [], sources: [] },
    ...overrides
  });

  const allOutputs: AgentOutput[] = [
    plannerV2,
    // Các bản Script/Packaging/6a cũ từ Plan v1 trên Ngày 1 (kể cả draft không có basedOn nhưng tạo trước plannerV2, và bản stale)
    makeItemOut({
      id: 'out_d1_script_v1',
      itemId: stuckDay1.id,
      agentId: 'script',
      version: 1,
      status: 'draft',
      createdAt: '2026-11-26T10:10:00.000Z'
    }),
    makeItemOut({
      id: 'out_d1_script_v5',
      itemId: stuckDay1.id,
      agentId: 'script',
      version: 5,
      status: 'stale',
      basedOn: { planner: 1 },
      createdAt: '2026-11-26T10:55:00.000Z'
    }),
    makeItemOut({
      id: 'out_d1_packaging_v1',
      itemId: stuckDay1.id,
      agentId: 'packaging',
      version: 1,
      status: 'stale',
      basedOn: { planner: 1 },
      createdAt: '2026-11-26T10:56:00.000Z'
    }),
    makeItemOut({
      id: 'out_d1_image_v1',
      itemId: stuckDay1.id,
      agentId: 'image_gen',
      version: 1,
      status: 'stale',
      basedOn: { planner: 1 },
      createdAt: '2026-11-26T10:58:00.000Z'
    }),
    // Bản Script hợp lệ ĐÃ TẠO MỚI cho Ngày 2 thuộc Plan v2 -> PHẢI GIỮ NGUYÊN
    makeItemOut({
      id: 'out_d2_script_v2_valid',
      itemId: validV2Day2.id,
      agentId: 'script',
      version: 1,
      status: 'approved',
      basedOn: { planner: 2 },
      createdAt: '2026-11-26T11:45:00.000Z',
      approvedAt: '2026-11-26T11:46:00.000Z'
    }),
    // Bản Script của mục thủ công -> PHẢI GIỮ NGUYÊN
    makeItemOut({
      id: 'out_manual_d8_script',
      itemId: manualDay8.id,
      agentId: 'script',
      version: 1,
      status: 'approved',
      createdAt: '2026-11-25T08:00:00.000Z'
    })
  ];

  // Pass 1: Phát hiện Ngày 1 chỉ còn output lỗi thời của plan cũ
  const preScan = findObsoleteItemOutputsForPlannerSync({
    outputs: allOutputs,
    channelId,
    plannerOutput: plannerV2,
    plannerItemIds: [stuckDay1.id, validV2Day2.id]
  });
  assert.deepEqual(preScan.itemsWithOnlyObsoleteOutputs, [stuckDay1.id]);

  // Pass 2: Reconcile với forceResetItemIds -> Ngày 1 được reset sạch về 'idea' & xóa contentGenre cũ; Ngày 2 giữ nguyên 'in_progress'
  const synced = reconcileCalendarItemsWithPlannerOutput({
    existingItems: [stuckDay1, validV2Day2, manualDay8],
    plannerOutput: plannerV2,
    ownerId,
    channelId,
    defaultFormatId: 'reels',
    availableFormatIds: ['reels'],
    resetStatusOnContentChange: true,
    forceResetItemIds: preScan.itemsWithOnlyObsoleteOutputs
  });
  const newDay1 = synced.items.find((i) => i.day === 1)!;
  const newDay2 = synced.items.find((i) => i.day === 2)!;
  const keptManual = synced.items.find((i) => i.id === manualDay8.id)!;

  assert.equal(newDay1.status, 'idea');
  assert.equal(newDay1.contentGenre, undefined);
  assert.ok(synced.resetItemIds.includes(stuckDay1.id));
  assert.equal(newDay2.status, 'in_progress');
  assert.equal(keptManual.status, 'in_progress');

  // Pass 3: Tập output cần xóa bao gồm toàn bộ 4 output cũ trên Ngày 1, KHÔNG xóa output cấp kênh, output v2 Ngày 2 hay mục manual
  const finalPurge = findObsoleteItemOutputsForPlannerSync({
    outputs: allOutputs,
    channelId,
    plannerOutput: plannerV2,
    resetItemIds: synced.resetItemIds,
    deletedItemIds: synced.duplicateIdsToDelete,
    plannerItemIds: [stuckDay1.id, validV2Day2.id]
  });

  assert.deepEqual(
    finalPurge.obsoleteOutputIds.sort(),
    ['out_d1_image_v1', 'out_d1_packaging_v1', 'out_d1_script_v1', 'out_d1_script_v5']
  );
  assert.equal(finalPurge.obsoleteOutputIdSet.has('out_planner_v2'), false);
  assert.equal(finalPurge.obsoleteOutputIdSet.has('out_d2_script_v2_valid'), false);
  assert.equal(finalPurge.obsoleteOutputIdSet.has('out_manual_d8_script'), false);
});




