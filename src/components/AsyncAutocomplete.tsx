import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import { useDebouncedSearch } from '../hooks/useDebounce';
import {
  DEFAULT_AUTOCOMPLETE_PAGE_LIMIT,
  DEFAULT_SEARCH_DEBOUNCE_MS,
  PaginatedSearchResult,
  SearchOptionItem,
  computeAutocompleteKeyNavigation,
  createLatestRequestGuard,
  searchAndPaginateOptions
} from '../utils/contextBuilder';

export type AutocompleteEntityType = 'calendar_items' | 'channels' | 'platforms';

export interface AsyncAutocompleteProps {
  /** ID của phần tử chính (giữ nguyên id cũ của select để label htmlFor & test hoạt động bình thường) */
  id?: string;
  /** Nhãn aria-label cho hỗ trợ tiếp cận & kiểm thử */
  ariaLabel?: string;
  /** Giá trị đang được chọn (giữ nguyên contract value: string) */
  value: string;
  /** Hàm callback khi người dùng chọn giá trị mới (giữ nguyên contract onChange: (val: string) => void) */
  onChange: (nextValue: string) => void;
  /** Loại dữ liệu cần truy vấn từ API server (/api/search/options) */
  entity: AutocompleteEntityType;
  /** Tham số ngữ cảnh: lọc theo channelId (cho calendar_items) */
  channelId?: string;
  /** Tham số ngữ cảnh: platform hiện tại của kênh (cho platforms) */
  contextChannelPlatformId?: string;
  /** Nhãn cho tùy chọn rỗng (value=""), ví dụ "-- Nhập độc lập / Không chọn --" */
  emptyOptionLabel?: string;
  /** Placeholder cho ô tìm kiếm bên trong Autocomplete */
  searchPlaceholder?: string;
  /** Placeholder khi chưa chọn giá trị nào và không có emptyOptionLabel */
  placeholder?: string;
  /** Danh sách option dự phòng từ client state để hiển thị tức thì label của giá trị đã chọn hoặc fallback khi offline */
  fallbackOptions?: SearchOptionItem[];
  /** Số lượng kết quả mỗi trang (mặc định 20) */
  pageSize?: number;
  /** Class tùy chỉnh cho nút trigger */
  className?: string;
  /** Vô hiệu hóa control */
  disabled?: boolean;
  /** Dấu thời gian hoặc số đếm khi dữ liệu nguồn thay đổi để làm mới cache tìm kiếm */
  dataVersion?: number | string;
}

export const AsyncAutocomplete: React.FC<AsyncAutocompleteProps> = ({
  id,
  ariaLabel,
  value,
  onChange,
  entity,
  channelId,
  contextChannelPlatformId,
  emptyOptionLabel,
  searchPlaceholder = 'Gõ từ khóa để tìm kiếm (Enter tìm ngay)...',
  placeholder = '-- Chọn một mục --',
  fallbackOptions = [],
  pageSize = DEFAULT_AUTOCOMPLETE_PAGE_LIMIT,
  className = '',
  disabled = false,
  dataVersion
}) => {
  const generatedId = useId();
  const controlId = id || `async-autocomplete-${generatedId}`;
  const listboxId = `${controlId}-listbox`;

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [items, setItems] = useState<SearchOptionItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [apiSelectedOption, setApiSelectedOption] = useState<SearchOptionItem | null>(null);
  const [alignDropdownRight, setAlignDropdownRight] = useState<boolean>(false);

  const {
    inputValue,
    debouncedQuery,
    isDebouncing,
    setInputValue,
    flushImmediate,
    clearImmediate
  } = useDebouncedSearch('', DEFAULT_SEARCH_DEBOUNCE_MS);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const lastFetchedSignatureRef = useRef<string>('');

  const emptyOptionItem: SearchOptionItem | undefined = useMemo(() => {
    if (!emptyOptionLabel) return undefined;
    return {
      value: '',
      label: emptyOptionLabel,
      sublabel: 'Tùy chọn mặc định / không chọn mục cụ thể',
      badge: 'Mặc định'
    };
  }, [emptyOptionLabel]);

  // Luôn giải quyết đúng label của giá trị đang chọn kể cả khi giá trị đó chưa nằm trong kết quả search hiện tại (ví dụ form chỉnh sửa)
  const resolvedSelectedOption: SearchOptionItem | null = useMemo(() => {
    if (value === '') {
      return emptyOptionItem || null;
    }
    const fromCurrentItems = items.find((it) => it.value === value);
    if (fromCurrentItems) return fromCurrentItems;
    if (apiSelectedOption && apiSelectedOption.value === value) {
      return apiSelectedOption;
    }
    const fromFallback = fallbackOptions.find((it) => it.value === value);
    if (fromFallback) return fromFallback;
    return {
      value,
      label: value
    };
  }, [value, emptyOptionItem, items, apiSelectedOption, fallbackOptions]);

  // Danh sách hiển thị trong dropdown: nếu có emptyOptionLabel và từ khóa rỗng hoặc khớp emptyOptionLabel thì gắn lên đầu
  const displayOptions: SearchOptionItem[] = useMemo(() => {
    if (!emptyOptionItem) return items;
    const qNorm = (debouncedQuery || '').trim().toLowerCase();
    const matchesEmpty = !qNorm || emptyOptionItem.label.toLowerCase().includes(qNorm);
    if (!matchesEmpty) return items;
    const withoutEmpty = items.filter((it) => it.value !== '');
    return [emptyOptionItem, ...withoutEmpty];
  }, [items, emptyOptionItem, debouncedQuery]);

  // Hàm gọi API search phía server (/api/search/options) kèm AbortController & chống race condition
  const fetchOptionsFromServer = useCallback(
    async (targetQuery: string, targetPage: number, append: boolean, forceFetch: boolean = false) => {
      const trimmed = (targetQuery || '').trim();
      const signature = `${entity}|${channelId || ''}|${contextChannelPlatformId || ''}|${trimmed}|${targetPage}|${pageSize}|${dataVersion ?? ''}`;

      if (!forceFetch && !append && signature === lastFetchedSignatureRef.current && items.length > 0) {
        return;
      }

      const { requestId, signal } = requestGuardRef.current.nextRequest();
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        const params = new URLSearchParams({
          entity,
          q: trimmed,
          page: String(targetPage),
          limit: String(pageSize),
          selectedValue: value || ''
        });
        if (channelId) params.set('channelId', channelId);
        if (contextChannelPlatformId) params.set('contextChannelPlatformId', contextChannelPlatformId);
        if (emptyOptionLabel) params.set('emptyOptionLabel', emptyOptionLabel);

        const response = await fetch(`/api/search/options?${params.toString()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal
        });

        if (!requestGuardRef.current.isLatest(requestId)) {
          return;
        }

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = (await response.json()) as PaginatedSearchResult;
        if (!requestGuardRef.current.isLatest(requestId)) {
          return;
        }

        // Nếu server chưa kịp đồng bộ dữ liệu trong khi fallbackOptions có dữ liệu, kết hợp fallbackOptions an toàn
        const useFallback =
          data.total < fallbackOptions.length &&
          fallbackOptions.length > 0;

        const effectiveResult: PaginatedSearchResult = useFallback
          ? searchAndPaginateOptions({
              allOptions: fallbackOptions,
              query: trimmed,
              page: targetPage,
              limit: pageSize,
              selectedValue: value,
              emptyOption: emptyOptionItem
            })
          : data;

        lastFetchedSignatureRef.current = signature;
        setPage(effectiveResult.page);
        setTotal(effectiveResult.total);
        setHasMore(effectiveResult.hasMore);
        if (effectiveResult.selectedOption) {
          setApiSelectedOption(effectiveResult.selectedOption);
        }
        setItems((prev) => {
          if (!append) return effectiveResult.items;
          const existingValues = new Set(prev.map((p) => p.value));
          const merged = [...prev];
          for (const nextItem of effectiveResult.items) {
            if (!existingValues.has(nextItem.value)) {
              merged.push(nextItem);
            }
          }
          return merged;
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return;
        }
        if (!requestGuardRef.current.isLatest(requestId)) {
          return;
        }
        const fallbackPaginated = searchAndPaginateOptions({
          allOptions: fallbackOptions,
          query: trimmed,
          page: targetPage,
          limit: pageSize,
          selectedValue: value,
          emptyOption: emptyOptionItem
        });
        setPage(fallbackPaginated.page);
        setTotal(fallbackPaginated.total);
        setHasMore(fallbackPaginated.hasMore);
        if (fallbackPaginated.selectedOption) {
          setApiSelectedOption(fallbackPaginated.selectedOption);
        }
        setItems((prev) => (append ? [...prev, ...fallbackPaginated.items] : fallbackPaginated.items));
      } finally {
        if (requestGuardRef.current.isLatest(requestId)) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [
      entity,
      channelId,
      contextChannelPlatformId,
      pageSize,
      dataVersion,
      value,
      emptyOptionLabel,
      fallbackOptions,
      emptyOptionItem,
      items.length
    ]
  );

  // Tự động gọi API tìm kiếm khi debouncedQuery thay đổi hoặc khi mở dropdown
  useEffect(() => {
    if (!isOpen) return;
    fetchOptionsFromServer(debouncedQuery, 1, false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, debouncedQuery, entity, channelId, contextChannelPlatformId, dataVersion]);

  // Giải quyết thông tin selectedOption từ server nếu giá trị được chọn từ bên ngoài chưa có trong fallbackOptions
  useEffect(() => {
    if (!value) {
      setApiSelectedOption(emptyOptionItem || null);
      return;
    }
    const foundLocal =
      items.find((it) => it.value === value) ||
      fallbackOptions.find((it) => it.value === value);
    if (foundLocal) {
      setApiSelectedOption(foundLocal);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const params = new URLSearchParams({
      entity,
      q: '',
      page: '1',
      limit: '1',
      selectedValue: value
    });
    if (channelId) params.set('channelId', channelId);
    if (contextChannelPlatformId) params.set('contextChannelPlatformId', contextChannelPlatformId);

    fetch(`/api/search/options?${params.toString()}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PaginatedSearchResult | null) => {
        if (!cancelled && data?.selectedOption) {
          setApiSelectedOption(data.selectedOption);
        }
      })
      .catch(() => {
        // ignore
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [value, entity, channelId, contextChannelPlatformId, items, fallbackOptions, emptyOptionItem]);

  // Đóng dropdown khi click ra ngoài và hủy request đang chạy khi unmount
  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  useEffect(() => {
    const guard = requestGuardRef.current;
    return () => {
      guard.abortCurrent();
    };
  }, []);

  const updateDropdownHorizontalAlignment = useCallback(() => {
    if (typeof window === 'undefined' || !containerRef.current) return;
    if (window.innerWidth < 640) {
      setAlignDropdownRight(false);
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    const desiredWidth = Math.max(rect.width, 340);
    const wouldOverflowRight = rect.left + desiredWidth > window.innerWidth - 12;
    const fitsIfRightAligned = rect.right - desiredWidth >= 12;
    setAlignDropdownRight(wouldOverflowRight && fitsIfRightAligned);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updateDropdownHorizontalAlignment();
    window.addEventListener('resize', updateDropdownHorizontalAlignment);
    return () => {
      window.removeEventListener('resize', updateDropdownHorizontalAlignment);
    };
  }, [isOpen, updateDropdownHorizontalAlignment]);

  const handleOpenDropdown = useCallback(() => {
    if (disabled) return;
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        updateDropdownHorizontalAlignment();
        window.setTimeout(() => {
          searchInputRef.current?.focus();
        }, 15);
      } else {
        setActiveIndex(-1);
      }
      return next;
    });
  }, [disabled, updateDropdownHorizontalAlignment]);

  const handleSelectOption = useCallback(
    (opt: SearchOptionItem) => {
      setApiSelectedOption(opt);
      onChange(opt.value);
      setIsOpen(false);
      setActiveIndex(-1);
    },
    [onChange]
  );

  const handleLoadMore = useCallback(() => {
    if (isLoading || isLoadingMore || !hasMore) return;
    const nextPage = page + 1;
    fetchOptionsFromServer(debouncedQuery, nextPage, true, true);
  }, [isLoading, isLoadingMore, hasMore, page, debouncedQuery, fetchOptionsFromServer]);

  const handleListScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!hasMore || isLoading || isLoadingMore) return;
      const target = e.currentTarget;
      const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
      if (distanceToBottom <= 36) {
        handleLoadMore();
      }
    },
    [hasMore, isLoading, isLoadingMore, handleLoadMore]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (disabled) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Escape') {
        const nav = computeAutocompleteKeyNavigation({
          key: e.key,
          isOpen,
          activeIndex,
          itemCount: displayOptions.length
        });

        if (nav.action === 'navigate') {
          e.preventDefault();
          setIsOpen(nav.nextIsOpen);
          setActiveIndex(nav.nextActiveIndex);
          return;
        }

        if (nav.action === 'select_active') {
          e.preventDefault();
          const chosen = displayOptions[nav.nextActiveIndex];
          if (chosen) {
            handleSelectOption(chosen);
          }
          return;
        }

        if (nav.action === 'trigger_immediate_search') {
          e.preventDefault();
          if (!isOpen) {
            setIsOpen(true);
            return;
          }
          // Nhấn Enter khi đang gõ từ khóa: kích hoạt search ngay lập tức, không chờ debounce 300ms
          const committed = flushImmediate();
          fetchOptionsFromServer(committed, 1, false, true);
          return;
        }

        if (nav.action === 'close') {
          e.preventDefault();
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }
    },
    [
      disabled,
      isOpen,
      activeIndex,
      displayOptions,
      handleSelectOption,
      flushImmediate,
      fetchOptionsFromServer
    ]
  );

  // Đảm bảo mục đang active bằng bàn phím luôn cuộn vào vùng nhìn thấy
  useEffect(() => {
    if (!isOpen || activeIndex < 0 || !listContainerRef.current) return;
    const activeEl = listContainerRef.current.querySelector(
      `[data-autocomplete-index="${activeIndex}"]`
    ) as HTMLElement | null;
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, activeIndex]);

  const showLoadingState = isLoading || isDebouncing;

  return (
    <div ref={containerRef} className={`relative min-w-0 max-w-full ${className}`}>
      <button
        id={controlId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        onClick={handleOpenDropdown}
        onKeyDown={handleKeyDown}
        className={`w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full flex items-center justify-between gap-2 text-left bg-white dark:bg-[#161B22] border rounded-lg px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
          isOpen
            ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-600/15 dark:ring-blue-500/20'
            : 'border-slate-300 dark:border-[#394457] hover:border-slate-400 dark:hover:border-[#4B586E]'
        } ${disabled ? 'opacity-60 cursor-not-allowed bg-slate-50 dark:bg-[#1C222D]' : 'cursor-pointer'}`}
      >
        <span className="min-w-0 flex-1 truncate">
          {resolvedSelectedOption ? (
            <span className="text-slate-900 dark:text-slate-100">{resolvedSelectedOption.label}</span>
          ) : (
            <span className="text-slate-400 dark:text-slate-500">{placeholder}</span>
          )}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {resolvedSelectedOption?.badge && value !== '' && (
            <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] text-[10px] font-medium text-slate-600 dark:text-slate-400">
              {resolvedSelectedOption.badge}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-500 dark:text-[#8B98AB] transition-transform ${isOpen ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''}`}
          />
        </span>
      </button>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ? `Danh sách ${ariaLabel}` : 'Danh sách kết quả tìm kiếm'}
          className={`absolute top-full mt-1.5 w-full sm:w-auto sm:min-w-[max(100%,21rem)] max-w-[calc(100vw-1.5rem)] bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-xl z-50 overflow-hidden ${
            alignDropdownRight ? 'right-0 left-auto' : 'left-0 right-0 sm:right-auto'
          }`}
        >
          {/* Thanh tìm kiếm có Debounce 300ms + Enter tìm ngay + Xóa reset ngay */}
          <div className="p-2 border-b border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={inputValue}
                aria-label={ariaLabel ? `Tìm trong ${ariaLabel}` : 'Ô tìm kiếm Autocomplete'}
                placeholder={searchPlaceholder}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setInputValue(nextVal);
                  setActiveIndex(-1);
                  // Khi xóa hết nội dung thì reset kết quả ngay lập tức
                  if (nextVal === '') {
                    fetchOptionsFromServer('', 1, false, true);
                  }
                }}
                onKeyDown={handleKeyDown}
                className="w-full min-h-[38px] sm:min-h-[34px] bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-600/15 dark:focus:ring-blue-500/20"
              />
              {showLoadingState ? (
                <Loader2
                  aria-label="Đang tải kết quả tìm kiếm"
                  className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 animate-spin absolute right-2.5"
                />
              ) : (
                inputValue && (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa Autocomplete"
                    onClick={() => {
                      clearImmediate();
                      setActiveIndex(-1);
                      fetchOptionsFromServer('', 1, false, true);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1 mt-1.5 px-1 text-[10px] text-slate-500 dark:text-[#8B98AB]">
              <span>
                {showLoadingState
                  ? 'Đang tìm kiếm (debounce 300ms)...'
                  : `Hiển thị ${items.length}/${total} kết quả`}
              </span>
              <span className="hidden sm:inline">↑↓ chọn · Enter xác nhận · Esc đóng</span>
            </div>
          </div>

          {/* Danh sách kết quả kèm hỗ trợ cuộn vô hạn */}
          <div
            ref={listContainerRef}
            onScroll={handleListScroll}
            className="max-h-[min(15rem,calc(100dvh-14rem))] overflow-y-auto divide-y divide-slate-100 dark:divide-[#212836]"
          >
            {showLoadingState && displayOptions.length === 0 ? (
              <div
                role="status"
                aria-label="Đang tải danh sách Autocomplete"
                className="p-3 space-y-2"
              >
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200/70 dark:border-[#2A3240]/70 animate-pulse flex items-center justify-between gap-2"
                  >
                    <div className="space-y-1.5 flex-1">
                      <div className="h-3 w-2/3 bg-slate-200 dark:bg-[#2A3240] rounded" />
                      <div className="h-2.5 w-1/2 bg-slate-100 dark:bg-[#1F2631] rounded" />
                    </div>
                    <div className="h-4 w-12 bg-slate-200 dark:bg-[#2A3240] rounded" />
                  </div>
                ))}
              </div>
            ) : displayOptions.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-slate-500 dark:text-[#8B98AB]">
                Không tìm thấy kết quả phù hợp{inputValue.trim() ? ` với "${inputValue.trim()}"` : ''}
              </div>
            ) : (
              displayOptions.map((opt, index) => {
                const isSelected = opt.value === value;
                const isHighlighted = index === activeIndex;
                return (
                  <button
                    key={`${opt.value || '__empty__'}-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-autocomplete-index={index}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => handleSelectOption(opt)}
                    className={`w-full text-left px-3 py-2 min-h-[44px] sm:min-h-[38px] text-xs transition-colors flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-900 dark:text-blue-200 font-semibold'
                        : isHighlighted
                        ? 'bg-slate-100 dark:bg-[#1F2631] text-slate-900 dark:text-slate-100 font-medium'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />}
                        <span className="whitespace-normal [overflow-wrap:anywhere] leading-snug">{opt.label}</span>
                      </div>
                      {opt.sublabel && (
                        <div
                          className={`text-[11px] whitespace-normal [overflow-wrap:anywhere] leading-snug mt-0.5 ${
                            isSelected ? 'text-blue-700/80 dark:text-blue-300/80' : 'text-slate-500 dark:text-[#8B98AB]'
                          }`}
                        >
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                    {opt.badge && (
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] ${
                          isSelected
                            ? 'bg-blue-100 dark:bg-blue-500/20 border-blue-200 dark:border-blue-500/35 text-blue-800 dark:text-blue-300'
                            : 'bg-slate-100 dark:bg-[#1F2631] border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </button>
                );
              })
            )}

            {/* Nút tải thêm kết quả / trạng thái phân trang */}
            {hasMore && (
              <div className="p-2 bg-slate-50 dark:bg-[#1C222D] text-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className="w-full py-1.5 px-3 rounded-lg bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-slate-300 dark:border-[#394457] text-[11px] text-slate-800 dark:text-slate-200 font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {isLoadingMore ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Đang tải thêm...</span>
                    </>
                  ) : (
                    <span>
                      Tải thêm kết quả ({items.length}/{total})
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
