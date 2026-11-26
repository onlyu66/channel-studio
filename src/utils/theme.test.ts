import test from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_STORAGE_KEY,
  applyResolvedThemeToRoot,
  getRechartsThemeTokens,
  getThemeOptionLabelVi,
  normalizeThemePreference,
  readStoredThemePreference,
  resolveEffectiveTheme,
  writeStoredThemePreference
} from './theme';

test('T-DARK-1: normalizeThemePreference & resolveEffectiveTheme handle light, dark, system and invalid inputs', () => {
  assert.equal(normalizeThemePreference('light'), 'light');
  assert.equal(normalizeThemePreference('dark'), 'dark');
  assert.equal(normalizeThemePreference('system'), 'system');
  assert.equal(normalizeThemePreference(null), 'system');
  assert.equal(normalizeThemePreference('midnight'), 'system');

  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('light', false), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('dark', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});

test('T-DARK-2: readStoredThemePreference & writeStoredThemePreference persist cleanly and survive storage errors', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    }
  };

  assert.equal(readStoredThemePreference(mockStorage), 'system');
  writeStoredThemePreference('dark', mockStorage);
  assert.equal(mem.get(THEME_STORAGE_KEY), 'dark');
  assert.equal(readStoredThemePreference(mockStorage), 'dark');

  writeStoredThemePreference('light', mockStorage);
  assert.equal(readStoredThemePreference(mockStorage), 'light');

  const brokenStorage = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    }
  };
  assert.equal(readStoredThemePreference(brokenStorage), 'system');
  assert.doesNotThrow(() => writeStoredThemePreference('dark', brokenStorage));
});

test('T-DARK-3: applyResolvedThemeToRoot & getRechartsThemeTokens return valid Linear Graphite tokens', () => {
  const classes = new Set<string>();
  const fakeRoot = {
    classList: {
      toggle: (cls: string, force?: boolean) => {
        if (force) classes.add(cls);
        else classes.delete(cls);
        return classes.has(cls);
      }
    },
    dataset: {} as Record<string, string>,
    style: {} as Record<string, string>
  } as unknown as HTMLElement;

  applyResolvedThemeToRoot('dark', 'system', fakeRoot);
  assert.equal(classes.has('dark'), true);
  assert.equal(fakeRoot.dataset.theme, 'dark');
  assert.equal(fakeRoot.dataset.themePreference, 'system');
  assert.equal(fakeRoot.style.colorScheme, 'dark');

  applyResolvedThemeToRoot('light', 'light', fakeRoot);
  assert.equal(classes.has('dark'), false);
  assert.equal(fakeRoot.dataset.theme, 'light');
  assert.equal(fakeRoot.style.colorScheme, 'light');

  const darkChart = getRechartsThemeTokens('dark');
  const lightChart = getRechartsThemeTokens('light');
  assert.notEqual(darkChart.tooltipBg, lightChart.tooltipBg);
  assert.notEqual(darkChart.gridStroke, lightChart.gridStroke);
  assert.notEqual(darkChart.lineStroke, lightChart.lineStroke);

  assert.equal(getThemeOptionLabelVi('light'), 'Sáng');
  assert.equal(getThemeOptionLabelVi('dark'), 'Tối');
  assert.equal(getThemeOptionLabelVi('system'), 'Theo hệ thống');
});
