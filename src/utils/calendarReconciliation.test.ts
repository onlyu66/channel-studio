import test from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarItem } from '../types/domain';
import {
  computeCalendarPaginationState,
  computeDrawerNavigationState,
  computeDrawerTransitionClasses,
  deduplicateChannelCalendarItems,
  detectCalendarItemConflicts,
  DRAWER_TRANSITION_DURATION_MS,
  findEmptyCalendarDays,
  reconcileCalendarItemsWithPlannerOutput,
  reorderCalendarItemsByDragDrop,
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

