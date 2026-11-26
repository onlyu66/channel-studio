import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import {
  applyResolvedThemeToRoot,
  getThemeOptionLabelVi,
  normalizeThemePreference,
  readStoredThemePreference,
  resolveEffectiveTheme,
  ResolvedTheme,
  ThemePreference,
  writeStoredThemePreference
} from '../utils/theme';

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  systemPrefersDark: boolean;
  setPreference: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: 'system',
  resolvedTheme: 'light',
  systemPrefersDark: false,
  setPreference: () => {}
});

function detectSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    readStoredThemePreference()
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    detectSystemPrefersDark()
  );

  const resolvedTheme = useMemo(
    () => resolveEffectiveTheme(preference, systemPrefersDark),
    [preference, systemPrefersDark]
  );

  // Sync DOM root immediately when preference or OS theme changes
  useEffect(() => {
    applyResolvedThemeToRoot(resolvedTheme, preference);
  }, [resolvedTheme, preference]);

  // Listen to OS prefers-color-scheme changes in real time
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    setSystemPrefersDark(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    // Safari < 14 fallback
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    const normalized = normalizeThemePreference(next);
    setPreferenceState(normalized);
    writeStoredThemePreference(normalized);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolvedTheme,
      systemPrefersDark,
      setPreference
    }),
    [preference, resolvedTheme, systemPrefersDark, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  labelVi: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'light', labelVi: 'Sáng', icon: Sun },
  { id: 'dark', labelVi: 'Tối', icon: Moon },
  { id: 'system', labelVi: 'Theo hệ thống', icon: Monitor }
];

export function ThemeSwitcherButton({
  onOpenPopover
}: {
  onOpenPopover?: () => void;
}) {
  const { preference, resolvedTheme, systemPrefersDark, setPreference } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const ActiveIcon =
    preference === 'light' ? Sun : preference === 'dark' ? Moon : Monitor;

  const currentLabel = getThemeOptionLabelVi(preference);
  const titleText =
    preference === 'system'
      ? `Giao diện: Theo hệ thống (Đang ${resolvedTheme === 'dark' ? 'Tối' : 'Sáng'})`
      : `Giao diện: ${currentLabel}`;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="header-theme-switcher-btn"
        data-theme-preference={preference}
        data-resolved-theme={resolvedTheme}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={titleText}
        title={titleText}
        onClick={() => {
          setIsOpen((prev) => {
            const next = !prev;
            if (next) onOpenPopover?.();
            return next;
          });
        }}
        className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
      >
        <ActiveIcon className="w-4 h-4 shrink-0" />
      </button>

      {isOpen && (
        <div
          role="menu"
          data-testid="theme-switcher-popover"
          aria-label="Chọn chế độ giao diện"
          className="absolute right-0 top-full mt-1.5 z-50 w-52 bg-white dark:bg-[#1C222D] border border-slate-200 dark:border-[#394457] rounded-xl shadow-lg p-1.5 space-y-0.5"
        >
          <div className="px-2.5 py-1 text-[11px] font-medium text-slate-400 dark:text-[#8B98AB]">
            Giao diện hiển thị
          </div>
          {THEME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isSelected = preference === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                data-testid={`theme-option-${opt.id}`}
                onClick={() => {
                  setPreference(opt.id);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 min-h-[38px] sm:min-h-[34px] rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D] hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isSelected
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                  <span className="truncate">{opt.labelVi}</span>
                  {opt.id === 'system' && (
                    <span className="text-[10px] font-normal text-slate-400 dark:text-[#8B98AB]">
                      · {systemPrefersDark ? 'Tối' : 'Sáng'}
                    </span>
                  )}
                </span>
                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
