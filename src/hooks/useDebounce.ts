import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  shouldTriggerTrimmedSearch
} from '../utils/contextBuilder';

/**
 * Custom hook dùng chung để trì hoãn (debounce) một giá trị bất kỳ sau khoảng thời gian `delayMs` (mặc định 300ms).
 * Tự động dọn dẹp timer khi giá trị thay đổi hoặc khi component unmount.
 */
export function useDebounce<T>(
  value: T,
  delayMs: number = DEFAULT_SEARCH_DEBOUNCE_MS
): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedValue(value);
    }, Math.max(0, delayMs));

    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);

  return debouncedValue;
}

export interface UseDebouncedSearchReturn {
  /** Giá trị hiển thị tức thì trên ô input khi người dùng gõ phím */
  inputValue: string;
  /** Giá trị từ khóa đã qua debounce 300ms (hoặc cập nhật ngay khi xóa hết / nhấn Enter) */
  debouncedQuery: string;
  /** Trạng thái đang chờ kết thúc chu kỳ debounce 300ms */
  isDebouncing: boolean;
  /** Cập nhật giá trị input tức thì; nếu xóa rỗng sẽ reset kết quả ngay, nếu sau trim() không đổi thì không gọi lại search */
  setInputValue: (nextValue: string) => void;
  /** Thực thi search ngay lập tức (ví dụ khi nhấn phím Enter), bỏ qua thời gian chờ debounce */
  flushImmediate: (overrideValue?: string) => string;
  /** Xóa toàn bộ nội dung tìm kiếm và reset kết quả ngay lập tức */
  clearImmediate: () => void;
  /** Handler xử lý phím Enter (search ngay) và Escape cho thẻ <input> */
  handleSearchKeyDown: (
    e: React.KeyboardEvent<HTMLInputElement>,
    options?: {
      onEnterImmediate?: (committedQuery: string) => void;
      onEscape?: () => void;
      preventDefaultOnEnter?: boolean;
    }
  ) => void;
}

/**
 * Custom hook dùng chung cho toàn bộ các ô tìm kiếm và Autocomplete trong ứng dụng:
 * - Giữ `inputValue` cập nhật tức thì trên mỗi lần gõ phím.
 * - Chỉ cập nhật `debouncedQuery` sau khi người dùng ngừng gõ `delayMs` (300ms).
 * - Khi xóa hết nội dung (`''`) thì reset `debouncedQuery` về `''` ngay lập tức (không chờ 300ms).
 * - Khi nhấn `Enter` (`flushImmediate`) thì chốt `debouncedQuery` ngay lập tức (không chờ 300ms).
 * - Không kích hoạt lại search nếu `query.trim()` không thay đổi so với lần đã thực thi.
 * - Tự động dọn dẹp timer khi component unmount.
 */
export function useDebouncedSearch(
  initialValue: string = '',
  delayMs: number = DEFAULT_SEARCH_DEBOUNCE_MS
): UseDebouncedSearchReturn {
  const [inputValue, setInputValueState] = useState<string>(initialValue);
  const [debouncedQuery, setDebouncedQueryState] = useState<string>(initialValue);
  const [isDebouncing, setIsDebouncing] = useState<boolean>(false);

  const timerRef = useRef<number | null>(null);
  const latestInputRef = useRef<string>(initialValue);
  const committedTrimmedRef = useRef<string>((initialValue || '').trim());

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setInputValue = useCallback(
    (nextValue: string) => {
      const raw = nextValue ?? '';
      latestInputRef.current = raw;
      setInputValueState(raw);

      // Trường hợp biên 1: Khi xóa hết nội dung thì reset kết quả ngay, không chờ debounce
      if (raw === '') {
        clearTimer();
        setIsDebouncing(false);
        if (committedTrimmedRef.current !== '' || debouncedQuery !== '') {
          committedTrimmedRef.current = '';
          setDebouncedQueryState('');
        }
        return;
      }

      // Trường hợp biên 2: Không gọi lại search nếu query sau khi trim không thay đổi
      if (!shouldTriggerTrimmedSearch(raw, committedTrimmedRef.current)) {
        clearTimer();
        setIsDebouncing(false);
        return;
      }

      // Lên lịch debounce 300ms
      clearTimer();
      setIsDebouncing(true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const committed = raw.trim();
        committedTrimmedRef.current = committed;
        setDebouncedQueryState(committed);
        setIsDebouncing(false);
      }, Math.max(0, delayMs));
    },
    [clearTimer, delayMs, debouncedQuery]
  );

  const flushImmediate = useCallback(
    (overrideValue?: string): string => {
      const targetRaw = overrideValue !== undefined ? overrideValue : latestInputRef.current;
      const trimmed = (targetRaw || '').trim();
      clearTimer();
      latestInputRef.current = targetRaw;
      setInputValueState(targetRaw);
      setIsDebouncing(false);

      if (trimmed !== committedTrimmedRef.current || (targetRaw === '' && debouncedQuery !== '')) {
        committedTrimmedRef.current = trimmed;
        setDebouncedQueryState(trimmed);
      }
      return trimmed;
    },
    [clearTimer, debouncedQuery]
  );

  const clearImmediate = useCallback(() => {
    clearTimer();
    latestInputRef.current = '';
    committedTrimmedRef.current = '';
    setInputValueState('');
    setDebouncedQueryState('');
    setIsDebouncing(false);
  }, [clearTimer]);

  const handleSearchKeyDown = useCallback(
    (
      e: React.KeyboardEvent<HTMLInputElement>,
      options?: {
        onEnterImmediate?: (committedQuery: string) => void;
        onEscape?: () => void;
        preventDefaultOnEnter?: boolean;
      }
    ) => {
      if (e.key === 'Enter') {
        if (options?.preventDefaultOnEnter ?? true) {
          e.preventDefault();
        }
        const committed = flushImmediate();
        options?.onEnterImmediate?.(committed);
      } else if (e.key === 'Escape') {
        options?.onEscape?.();
      }
    },
    [flushImmediate]
  );

  // Dọn dẹp timer khi component unmount
  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  return {
    inputValue,
    debouncedQuery,
    isDebouncing,
    setInputValue,
    flushImmediate,
    clearImmediate,
    handleSearchKeyDown
  };
}
