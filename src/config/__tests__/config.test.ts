import { beforeEach, describe, expect, it } from 'vitest';
import {
  BASE_URL_STORAGE_KEY,
  DEFAULT_BASE_URL,
  DEFAULT_DRAWER_WIDTH,
  DRAWER_WIDTH_STORAGE_KEY,
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  clearBaseUrl,
  getDrawerWidthPreference,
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
  DEFAULT_SEMANTIC_PALETTE,
  MIN_TEXT_CONTRAST_RATIO,
  compositeOver,
  contrastRatio,
  enforceRuntimeSemanticPalette,
  relativeLuminance,
  validateSemanticPalette,
} from '../theme';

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
  });
});
