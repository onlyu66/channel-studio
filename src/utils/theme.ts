export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'channel_studio_theme';

export interface RechartsThemeTokens {
  gridStroke: string;
  axisStroke: string;
  tickFill: string;
  tickStrongFill: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  tooltipLabel: string;
  legendText: string;
  lineStroke: string;
  referenceRed: string;
}

export function normalizeThemePreference(raw: unknown): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function readStoredThemePreference(
  storage?: Pick<Storage, 'getItem'> | null
): ThemePreference {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!target) return 'system';
    return normalizeThemePreference(target.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function writeStoredThemePreference(
  preference: ThemePreference,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!target) return;
    target.setItem(THEME_STORAGE_KEY, normalizeThemePreference(preference));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function applyResolvedThemeToRoot(
  resolved: ResolvedTheme,
  preference: ThemePreference,
  rootEl?: HTMLElement | null
): void {
  const el =
    rootEl !== undefined
      ? rootEl
      : typeof document !== 'undefined'
        ? document.documentElement
        : null;
  if (!el) return;

  const isDark = resolved === 'dark';
  el.classList.toggle('dark', isDark);
  el.dataset.theme = resolved;
  el.dataset.themePreference = preference;
  el.style.colorScheme = resolved;
}

export function getThemeOptionLabelVi(preference: ThemePreference): string {
  switch (preference) {
    case 'light':
      return 'Sáng';
    case 'dark':
      return 'Tối';
    case 'system':
    default:
      return 'Theo hệ thống';
  }
}

export function getRechartsThemeTokens(resolved: ResolvedTheme): RechartsThemeTokens {
  if (resolved === 'dark') {
    return {
      gridStroke: '#2A3240',
      axisStroke: '#394457',
      tickFill: '#94A3B8',
      tickStrongFill: '#CBD5E1',
      tooltipBg: '#1C222D',
      tooltipBorder: '#394457',
      tooltipText: '#F1F5F9',
      tooltipLabel: '#CBD5E1',
      legendText: '#CBD5E1',
      lineStroke: '#E2E8F0',
      referenceRed: '#F87171'
    };
  }
  return {
    gridStroke: '#e2e8f0',
    axisStroke: '#cbd5e1',
    tickFill: '#475569',
    tickStrongFill: '#334155',
    tooltipBg: '#ffffff',
    tooltipBorder: '#cbd5e1',
    tooltipText: '#0f172a',
    tooltipLabel: '#334155',
    legendText: '#475569',
    lineStroke: '#0f172a',
    referenceRed: '#dc2626'
  };
}
