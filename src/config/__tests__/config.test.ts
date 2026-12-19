import { beforeEach, describe, expect, it } from 'vitest';
import {
  BASE_URL_STORAGE_KEY,
  DEFAULT_BASE_URL,
  DEFAULT_DRAWER_WIDTH,
  DRAWER_WIDTH_STORAGE_KEY,
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  clearBaseUrl,
  clearStoredBaseUrlOverride,
  getDrawerWidthPreference,
  getStoredBaseUrlOverride,
  isInsecureRemoteHttp,
  persistBaseUrl,
  resolveBaseUrl,
  setDrawerWidthPreference,
} from '../connection';
import {
  DEFAULT_BRANDING_CONFIG,
  getBrandingConfig,
} from '../branding';
import {
  ACCENT_STORAGE_KEY,
  DEFAULT_DARK_SEMANTIC_PALETTE,
  DEFAULT_LIGHT_SEMANTIC_PALETTE,
  DEFAULT_SEMANTIC_PALETTE,
  MIN_TEXT_CONTRAST_RATIO,
  THEME_STORAGE_KEY,
  applyAccentPreference,
  applyThemeTokens,
  assertThemeContrast,
  compositeOver,
  contrastRatio,
  enforceRuntimeSemanticPalette,
  getAccentPreference,
  getThemePreference,
  relativeLuminance,
  resolveTheme,
  setAccentPreference,
  setThemePreference,
  validateSemanticPalette,
  validateThemeContrast,
} from '../theme';
import {
  DEFAULT_POLICY_CONFIG,
  DENSITY_STORAGE_KEY,
  applyDensityToDocument,
  getLocalDensity,
  getPolicyConfig,
  setLocalDensity,
} from '../policy';

describe('connection config', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('resolves baseUrl in priority: env -> localStorage -> default', () => {
    expect(resolveBaseUrl('')).toBe(DEFAULT_BASE_URL);

    persistBaseUrl('http://127.0.0.1:4123/');
    expect(window.localStorage.getItem(BASE_URL_STORAGE_KEY)).toBe('http://127.0.0.1:4123');
    expect(resolveBaseUrl('')).toBe('http://127.0.0.1:4123');

    expect(resolveBaseUrl('https://clinic.internal:8443/')).toBe('https://clinic.internal:8443');

    clearBaseUrl();
    expect(window.localStorage.getItem(BASE_URL_STORAGE_KEY)).toBeNull();
    expect(resolveBaseUrl('')).toBe(DEFAULT_BASE_URL);
  });

  it('exposes explicit stored override helpers distinct from default resolution', () => {
    expect(getStoredBaseUrlOverride()).toBeNull();
    expect(resolveBaseUrl('')).toBe(DEFAULT_BASE_URL);

    persistBaseUrl('https://remote.clinic.local:8443/');
    expect(getStoredBaseUrlOverride()).toBe('https://remote.clinic.local:8443');

    clearStoredBaseUrlOverride();
    expect(getStoredBaseUrlOverride()).toBeNull();
    expect(window.localStorage.getItem(BASE_URL_STORAGE_KEY)).toBeNull();
  });

  it('detects insecure remote http while allowing loopback and https', () => {
    expect(isInsecureRemoteHttp('http://127.0.0.1:3000')).toBe(false);
    expect(isInsecureRemoteHttp('http://localhost:3000')).toBe(false);
    expect(isInsecureRemoteHttp('http://[::1]:3000')).toBe(false);
    expect(isInsecureRemoteHttp('https://clinic.example.com')).toBe(false);
    expect(isInsecureRemoteHttp('http://192.168.1.25:3000')).toBe(true);
    expect(isInsecureRemoteHttp('http://clinic.example.com:3000')).toBe(true);
    expect(isInsecureRemoteHttp('not-a-url')).toBe(false);
  });

  it('persists and clamps drawer width preference without storing clinical data', () => {
    expect(getDrawerWidthPreference()).toBe(DEFAULT_DRAWER_WIDTH);

    expect(setDrawerWidthPreference(200)).toBe(MIN_DRAWER_WIDTH);
    expect(getDrawerWidthPreference()).toBe(MIN_DRAWER_WIDTH);

    expect(setDrawerWidthPreference(999)).toBe(MAX_DRAWER_WIDTH);
    expect(getDrawerWidthPreference()).toBe(MAX_DRAWER_WIDTH);

    expect(setDrawerWidthPreference(520)).toBe(520);
    expect(window.localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY)).toBe('520');
    expect(Object.keys(window.localStorage)).toEqual([DRAWER_WIDTH_STORAGE_KEY]);
  });
});

describe('theme semantic contrast safety lock', () => {
  it('computes WCAG relative luminance and contrast ratio accurately', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#166534', '#166534')).toBeCloseTo(1, 5);
  });

  it('accepts DEFAULT_SEMANTIC_PALETTE with >= 4.5:1 contrast on BOTH canvas and tinted surfaces', () => {
    const result = validateSemanticPalette(DEFAULT_SEMANTIC_PALETTE);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.contrasts.pass).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.contrasts.unverified).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.contrasts.fail).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.contrasts.pureClinical).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.tintedContrasts.pass).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.tintedContrasts.unverified).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.tintedContrasts.fail).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(result.tintedContrasts.pureClinical).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(compositeOver('rgba(138, 79, 0, 0.09)', '#F6F6F5')).toBe('#ECE7DF');
  });

  it('rejects colors that pass canvas but fail on tinted background', () => {
    const result = validateSemanticPalette({
      ...DEFAULT_SEMANTIC_PALETTE,
      unverified: '#9A5B00',
      unverifiedBg: 'rgba(154, 91, 0, 0.25)',
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('tinted surface'))).toBe(true);
  });

  it('restores safe defaults when runtime CSS variables fail WCAG validation', () => {
    const el = document.createElement('div');
    el.style.setProperty('--bg-canvas', '#F6F6F5');
    el.style.setProperty('--color-unverified', '#FACC15');
    const enforced = enforceRuntimeSemanticPalette(el);
    expect(enforced.valid).toBe(false);
    expect(enforced.restored).toContain('unverified');
    expect(el.style.getPropertyValue('--color-unverified')).toBe(
      DEFAULT_SEMANTIC_PALETTE.unverified,
    );
  });

  it('rejects low-contrast semantic colors on paper surface', () => {
    const result = validateSemanticPalette({
      ...DEFAULT_SEMANTIC_PALETTE,
      unverified: '#FACC15',
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('unverified'))).toBe(true);
  });

  it('rejects indistinguishable hues between semantic signal colors', () => {
    const result = validateSemanticPalette({
      ...DEFAULT_SEMANTIC_PALETTE,
      unverified: '#B9261C',
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('too close'))).toBe(true);
  });

  it('enforces WCAG >= 4.5:1 for BOTH light and dark reading-room palettes', () => {
    expect(() => assertThemeContrast(DEFAULT_LIGHT_SEMANTIC_PALETTE, 'light')).not.toThrow();
    expect(() => assertThemeContrast(DEFAULT_DARK_SEMANTIC_PALETTE, 'dark')).not.toThrow();

    const darkResult = validateThemeContrast(DEFAULT_DARK_SEMANTIC_PALETTE);
    expect(darkResult.valid).toBe(true);
    expect(darkResult.contrasts.pass).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.contrasts.unverified).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.contrasts.fail).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.contrasts.pureClinical).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.tintedContrasts.pass).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.tintedContrasts.unverified).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.tintedContrasts.fail).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
    expect(darkResult.tintedContrasts.pureClinical).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);

    expect(() =>
      assertThemeContrast({ ...DEFAULT_DARK_SEMANTIC_PALETTE, fail: '#442222' }, 'broken-dark'),
    ).toThrow(/WCAG contrast lock failed/);
  });

  it('persists theme preference, applies data-theme, and restores dark defaults on violation', () => {
    window.localStorage.clear();
    const el = document.createElement('div');
    expect(getThemePreference()).toBe('light');

    setThemePreference('dark', el);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(resolveTheme('dark')).toBe('dark');
    expect(el.getAttribute('data-theme')).toBe('dark');

    const enforced = applyThemeTokens({ unverified: '#3A3A3A' }, 'dark', el);
    expect(enforced.valid).toBe(false);
    expect(enforced.restored).toContain('unverified');
    expect(el.style.getPropertyValue('--color-unverified')).toBe(
      DEFAULT_DARK_SEMANTIC_PALETTE.unverified,
    );
  });

  it('persists accent preference and applies data-accent (auto removes override so light=blue / dark=gold)', () => {
    window.localStorage.clear();
    const el = document.createElement('div');
    expect(getAccentPreference()).toBe('auto');

    setAccentPreference('gold', el);
    expect(window.localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('gold');
    expect(el.getAttribute('data-accent')).toBe('gold');

    setAccentPreference('auto', el);
    expect(window.localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('auto');
    expect(el.hasAttribute('data-accent')).toBe(false);

    applyAccentPreference('slate', el);
    expect(el.getAttribute('data-accent')).toBe('slate');
  });
});

describe('policy config & density (Layer 2/3)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete window.__CLINICAL_OS_POLICY__;
  });

  it('defaults to minimal clean unlocked state with empty extension slots', () => {
    expect(getPolicyConfig()).toEqual(DEFAULT_POLICY_CONFIG);
    expect(getPolicyConfig().composerSkillChips).toEqual([]);
    expect(getPolicyConfig().drawerSpecialtyCards).toEqual([]);
    expect(getPolicyConfig().lockProviderConfig).toBe(false);
  });

  it('merges declarative window overrides and clamps/sanitizes invalid entries', () => {
    window.__CLINICAL_OS_POLICY__ = {
      density: 'compact',
      defaultDrawerWidth: 9999,
      exportHeaderTemplate: '医院导出 {{case_id}}',
      lockProviderConfig: true,
      lockMcpReload: true,
      lockSourceMounts: false,
      composerSkillChips: [
        { id: 'c1', label: '骨伤摘要', command: '/summary', description: '生成摘要' },
        { id: ' ', label: 'bad', command: '/bad' },
      ],
      drawerSpecialtyCards: [
        { id: 's1', title: '质控提醒', summary: '核查过敏史', badge: '科室' },
      ],
    };
    const cfg = getPolicyConfig();
    expect(cfg.density).toBe('compact');
    expect(cfg.defaultDrawerWidth).toBe(MAX_DRAWER_WIDTH);
    expect(cfg.exportHeaderTemplate).toBe('医院导出 {{case_id}}');
    expect(cfg.lockProviderConfig).toBe(true);
    expect(cfg.lockMcpReload).toBe(true);
    expect(cfg.lockSourceMounts).toBe(false);
    expect(cfg.composerSkillChips).toHaveLength(1);
    expect(cfg.drawerSpecialtyCards).toHaveLength(1);
  });

  it('persists local density preference and applies data-density attribute', () => {
    const el = document.createElement('div');
    expect(getLocalDensity()).toBeNull();
    setLocalDensity('compact', el);
    expect(window.localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('compact');
    expect(getLocalDensity()).toBe('compact');
    expect(el.getAttribute('data-density')).toBe('compact');

    applyDensityToDocument('comfortable', el);
    expect(el.getAttribute('data-density')).toBe('comfortable');
  });
});

describe('branding config', () => {
  beforeEach(() => {
    delete window.__CLINICAL_OS_BRANDING__;
  });

  it('returns defaults and applies declarative window/call overrides cleanly', () => {
    expect(getBrandingConfig()).toEqual(DEFAULT_BRANDING_CONFIG);

    window.__CLINICAL_OS_BRANDING__ = {
      appName: '协和骨伤临床工作台',
      welcomeTitle: '   ',
    };
    const merged = getBrandingConfig();
    expect(merged.appName).toBe('协和骨伤临床工作台');
    expect(merged.welcomeTitle).toBe(DEFAULT_BRANDING_CONFIG.welcomeTitle);

    expect(getBrandingConfig({ appName: 'Override Name' }).appName).toBe('Override Name');

    // Custom single white-label logoUrl clears default dark logo so brands never mix
    const customSingle = getBrandingConfig({ logoUrl: 'https://clinic.example/logo.svg' });
    expect(customSingle.logoUrl).toBe('https://clinic.example/logo.svg');
    expect(customSingle.logoDarkUrl).toBeUndefined();
  });
});
