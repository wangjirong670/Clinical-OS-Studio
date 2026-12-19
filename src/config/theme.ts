import { syncDesktopWindowTheme } from '../desktop/bridge';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type AccentPreference = 'auto' | 'blue' | 'gold' | 'slate' | 'plum' | 'neutral';

export const THEME_STORAGE_KEY = 'clinical_os_studio.theme';
export const ACCENT_STORAGE_KEY = 'clinical_os_studio.accent';

export interface SemanticPalette {
  background: string;
  pass: string;
  unverified: string;
  fail: string;
  pureClinical: string;
  passBg?: string;
  unverifiedBg?: string;
  failBg?: string;
  pureClinicalBg?: string;
}

export interface PaletteValidationResult {
  valid: boolean;
  errors: string[];
  contrasts: {
    pass: number;
    unverified: number;
    fail: number;
    pureClinical: number;
  };
  tintedContrasts: {
    pass: number;
    unverified: number;
    fail: number;
    pureClinical: number;
  };
}

export interface RuntimePaletteEnforcementResult extends PaletteValidationResult {
  restored: Array<keyof SemanticPalette>;
}

export const MIN_TEXT_CONTRAST_RATIO = 4.5;
export const MIN_SIGNAL_HUE_DISTANCE = 25;

export const DEFAULT_LIGHT_SEMANTIC_PALETTE: SemanticPalette = {
  background: '#F6F6F5',
  pass: '#166534',
  unverified: '#8A4F00',
  fail: '#B91C1C',
  pureClinical: '#57534E',
  passBg: 'rgba(22, 101, 52, 0.08)',
  unverifiedBg: 'rgba(138, 79, 0, 0.09)',
  failBg: 'rgba(185, 28, 28, 0.08)',
  pureClinicalBg: 'rgba(87, 83, 78, 0.08)',
};

export const DEFAULT_DARK_SEMANTIC_PALETTE: SemanticPalette = {
  background: '#18191B',
  pass: '#6EE7A0',
  unverified: '#F2BE5C',
  fail: '#F88888',
  pureClinical: '#B8B4AC',
  passBg: 'rgba(110, 231, 160, 0.14)',
  unverifiedBg: 'rgba(242, 190, 92, 0.14)',
  failBg: 'rgba(248, 136, 136, 0.14)',
  pureClinicalBg: 'rgba(184, 180, 172, 0.14)',
};

/** Backwards-compatible alias for light mode defaults. */
export const DEFAULT_SEMANTIC_PALETTE: SemanticPalette = DEFAULT_LIGHT_SEMANTIC_PALETTE;

export function getDefaultSemanticPalette(theme: ResolvedTheme = 'light'): SemanticPalette {
  return theme === 'dark' ? DEFAULT_DARK_SEMANTIC_PALETTE : DEFAULT_LIGHT_SEMANTIC_PALETTE;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Rgba extends Rgb {
  a: number;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isAccentPreference(value: unknown): value is AccentPreference {
  return (
    value === 'auto' ||
    value === 'blue' ||
    value === 'gold' ||
    value === 'slate' ||
    value === 'plum' ||
    value === 'neutral'
  );
}

export function getAccentPreference(): AccentPreference {
  const storage = getSafeStorage();
  const raw = storage?.getItem(ACCENT_STORAGE_KEY);
  return isAccentPreference(raw) ? raw : 'auto';
}

export function applyAccentPreference(
  pref: AccentPreference = getAccentPreference(),
  root?: HTMLElement,
): AccentPreference {
  const normalized: AccentPreference = isAccentPreference(pref) ? pref : 'auto';
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  if (target) {
    if (normalized === 'auto') {
      target.removeAttribute('data-accent');
    } else {
      target.setAttribute('data-accent', normalized);
    }
  }
  return normalized;
}

export function setAccentPreference(
  pref: AccentPreference,
  root?: HTMLElement,
): AccentPreference {
  const normalized = applyAccentPreference(pref, root);
  const storage = getSafeStorage();
  storage?.setItem(ACCENT_STORAGE_KEY, normalized);
  return normalized;
}

export function getThemePreference(): ThemePreference {
  const storage = getSafeStorage();
  const raw = storage?.getItem(THEME_STORAGE_KEY);
  return isThemePreference(raw) ? raw : 'light';
}

export function resolveTheme(pref: ThemePreference = getThemePreference()): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') {
    return pref;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }
  return 'light';
}

export function setThemePreference(
  pref: ThemePreference,
  root?: HTMLElement,
): ThemePreference {
  const normalized: ThemePreference = isThemePreference(pref) ? pref : 'light';
  const storage = getSafeStorage();
  storage?.setItem(THEME_STORAGE_KEY, normalized);
  applyThemeTokens(undefined, normalized, root);
  return normalized;
}

export function watchSystemTheme(onChange: (resolved: ResolvedTheme) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  let mql: MediaQueryList;
  try {
    mql = window.matchMedia('(prefers-color-scheme: dark)');
  } catch {
    return () => {};
  }

  const handler = (event: MediaQueryListEvent) => {
    onChange(event.matches ? 'dark' : 'light');
  };

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }
  // Legacy fallback
  if (typeof mql.addListener === 'function') {
    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }
  return () => {};
}

export function parseHexColor(hex: string): Rgb | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0]! + cleaned[0]!, 16);
    const g = parseInt(cleaned[1]! + cleaned[1]!, 16);
    const b = parseInt(cleaned[2]! + cleaned[2]!, 16);
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

export function parseColor(input: string): Rgba | null {
  const trimmed = input.trim();
  const hex = parseHexColor(trimmed);
  if (hex) {
    return { ...hex, a: 1 };
  }
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (!rgbaMatch) {
    return null;
  }
  const r = Number(rgbaMatch[1]);
  const g = Number(rgbaMatch[2]);
  const b = Number(rgbaMatch[3]);
  const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
  if (
    !Number.isFinite(r) ||
    !Number.isFinite(g) ||
    !Number.isFinite(b) ||
    !Number.isFinite(a) ||
    r < 0 ||
    r > 255 ||
    g < 0 ||
    g > 255 ||
    b < 0 ||
    b > 255 ||
    a < 0 ||
    a > 1
  ) {
    return null;
  }
  return { r, g, b, a };
}

function rgbToHex(rgb: Rgb): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(rgb.r), clamp(rgb.g), clamp(rgb.b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Composites a foreground color (hex or rgb/rgba) over an opaque background hex color.
 */
export function compositeOver(foregroundColor: string, backgroundHex: string): string | null {
  const fg = parseColor(foregroundColor);
  const bg = parseHexColor(backgroundHex);
  if (!fg || !bg) {
    return null;
  }
  const invA = 1 - fg.a;
  return rgbToHex({
    r: fg.r * fg.a + bg.r * invA,
    g: fg.g * fg.a + bg.g * invA,
    b: fg.b * fg.a + bg.b * invA,
  });
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/**
 * Calculates WCAG 2.1 relative luminance in [0, 1].
 */
export function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = linearizeChannel(rgb.r);
  const g = linearizeChannel(rgb.g);
  const b = linearizeChannel(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Calculates WCAG 2.1 contrast ratio in [1, 21].
 */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHue(rgb: Rgb): { hue: number; saturation: number } {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  if (delta === 0) {
    return { hue: 0, saturation: 0 };
  }

  let hue = 0;
  if (max === r) {
    hue = ((g - b) / delta) % 6;
  } else if (max === g) {
    hue = (b - r) / delta + 2;
  } else {
    hue = (r - g) / delta + 4;
  }
  hue = (hue * 60 + 360) % 360;

  const l = (max + min) / 2;
  const saturation = delta / (1 - Math.abs(2 * l - 1));
  return { hue, saturation };
}

export function circularHueDistance(hueA: number, hueB: number): number {
  const diff = Math.abs(hueA - hueB) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Enforces minimum WCAG 4.5:1 text contrast on both canvas background and composited
 * tinted background chips, plus hue distinguishability among PASS / UNVERIFIED / FAIL colors.
 */
export function validateSemanticPalette(palette: SemanticPalette): PaletteValidationResult {
  const errors: string[] = [];

  const keys: Array<'background' | 'pass' | 'unverified' | 'fail' | 'pureClinical'> = [
    'background',
    'pass',
    'unverified',
    'fail',
    'pureClinical',
  ];

  for (const key of keys) {
    if (!parseHexColor(palette[key])) {
      errors.push(`Invalid hex color for "${key}": ${palette[key]}`);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      contrasts: { pass: 0, unverified: 0, fail: 0, pureClinical: 0 },
      tintedContrasts: { pass: 0, unverified: 0, fail: 0, pureClinical: 0 },
    };
  }

  const contrasts = {
    pass: contrastRatio(palette.pass, palette.background),
    unverified: contrastRatio(palette.unverified, palette.background),
    fail: contrastRatio(palette.fail, palette.background),
    pureClinical: contrastRatio(palette.pureClinical, palette.background),
  };

  const bgMap: Record<'pass' | 'unverified' | 'fail' | 'pureClinical', string | undefined> = {
    pass: palette.passBg,
    unverified: palette.unverifiedBg,
    fail: palette.failBg,
    pureClinical: palette.pureClinicalBg,
  };

  const tintedContrasts = {
    pass: contrasts.pass,
    unverified: contrasts.unverified,
    fail: contrasts.fail,
    pureClinical: contrasts.pureClinical,
  };

  for (const role of ['pass', 'unverified', 'fail', 'pureClinical'] as const) {
    const ratio = contrasts[role];
    if (ratio < MIN_TEXT_CONTRAST_RATIO) {
      errors.push(
        `Semantic color "${role}" contrast ${ratio.toFixed(2)}:1 is below ${MIN_TEXT_CONTRAST_RATIO}:1 on ${palette.background}`,
      );
    }
    const tintedBgRaw = bgMap[role];
    if (tintedBgRaw) {
      const composited = compositeOver(tintedBgRaw, palette.background);
      if (!composited) {
        errors.push(`Invalid tinted background color for "${role}": ${tintedBgRaw}`);
      } else {
        const tintedRatio = contrastRatio(palette[role], composited);
        tintedContrasts[role] = tintedRatio;
        if (tintedRatio < MIN_TEXT_CONTRAST_RATIO) {
          errors.push(
            `Semantic color "${role}" contrast ${tintedRatio.toFixed(2)}:1 is below ${MIN_TEXT_CONTRAST_RATIO}:1 on tinted surface ${composited}`,
          );
        }
      }
    }
  }

  const passHsl = rgbToHue(parseHexColor(palette.pass)!);
  const unverifiedHsl = rgbToHue(parseHexColor(palette.unverified)!);
  const failHsl = rgbToHue(parseHexColor(palette.fail)!);

  const signalRoles: Array<{ name: string; hsl: { hue: number; saturation: number } }> = [
    { name: 'pass', hsl: passHsl },
    { name: 'unverified', hsl: unverifiedHsl },
    { name: 'fail', hsl: failHsl },
  ];

  for (const role of signalRoles) {
    if (role.hsl.saturation < 0.2) {
      errors.push(`Semantic signal "${role.name}" saturation is too low to distinguish from neutral gray`);
    }
  }

  const pairs: Array<[string, { hue: number }, string, { hue: number }]> = [
    ['pass', passHsl, 'unverified', unverifiedHsl],
    ['pass', passHsl, 'fail', failHsl],
    ['unverified', unverifiedHsl, 'fail', failHsl],
  ];

  for (const [aName, aHsl, bName, bHsl] of pairs) {
    const dist = circularHueDistance(aHsl.hue, bHsl.hue);
    if (dist < MIN_SIGNAL_HUE_DISTANCE) {
      errors.push(
        `Semantic signals "${aName}" and "${bName}" hues are too close (${dist.toFixed(1)}deg < ${MIN_SIGNAL_HUE_DISTANCE}deg)`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    contrasts,
    tintedContrasts,
  };
}

export function validateThemeContrast(
  palette: SemanticPalette,
): PaletteValidationResult {
  return validateSemanticPalette(palette);
}

export function assertThemeContrast(
  palette: SemanticPalette,
  label = 'theme',
): PaletteValidationResult {
  const result = validateSemanticPalette(palette);
  if (!result.valid) {
    throw new Error(`WCAG contrast lock failed for ${label}: ${result.errors.join('; ')}`);
  }
  return result;
}

const CSS_VAR_MAP: Array<[keyof SemanticPalette, string]> = [
  ['background', '--bg-canvas'],
  ['pass', '--color-pass'],
  ['unverified', '--color-unverified'],
  ['fail', '--color-fail'],
  ['pureClinical', '--color-pure'],
  ['passBg', '--color-pass-bg'],
  ['unverifiedBg', '--color-unverified-bg'],
  ['failBg', '--color-fail-bg'],
  ['pureClinicalBg', '--color-pure-bg'],
];

/**
 * Runtime safety lock for Layer 1 white-label themes across both light and dark modes.
 * Reads computed semantic CSS tokens from root (defaults to document.documentElement),
 * verifies WCAG 4.5:1 contrast on both canvas and tinted chip surfaces plus hue separation,
 * and restores safe default tokens for the resolved theme if any check fails.
 */
export function enforceRuntimeSemanticPalette(
  root?: HTMLElement,
  resolvedTheme?: ResolvedTheme,
): RuntimePaletteEnforcementResult {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  const attrTheme = target?.getAttribute('data-theme');
  const activeTheme: ResolvedTheme =
    resolvedTheme ?? (attrTheme === 'dark' ? 'dark' : 'light');
  const defaults = getDefaultSemanticPalette(activeTheme);

  if (!target || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    const base = validateSemanticPalette(defaults);
    return { ...base, restored: [] };
  }

  const computed = window.getComputedStyle(target);
  const readVar = (cssVar: string, fallback: string): string => {
    const inline = target.style.getPropertyValue(cssVar).trim();
    if (inline) return inline;
    const val = computed.getPropertyValue(cssVar).trim();
    return val || fallback;
  };

  const palette: SemanticPalette = {
    background: readVar('--bg-canvas', defaults.background),
    pass: readVar('--color-pass', defaults.pass),
    unverified: readVar('--color-unverified', defaults.unverified),
    fail: readVar('--color-fail', defaults.fail),
    pureClinical: readVar('--color-pure', defaults.pureClinical),
    passBg: readVar('--color-pass-bg', defaults.passBg!),
    unverifiedBg: readVar('--color-unverified-bg', defaults.unverifiedBg!),
    failBg: readVar('--color-fail-bg', defaults.failBg!),
    pureClinicalBg: readVar('--color-pure-bg', defaults.pureClinicalBg!),
  };

  const result = validateSemanticPalette(palette);
  if (result.valid) {
    return { ...result, restored: [] };
  }

  const restored: Array<keyof SemanticPalette> = [];
  for (const [key, cssVar] of CSS_VAR_MAP) {
    if (key === 'background') continue;
    const fallback = defaults[key];
    if (fallback !== undefined && palette[key] !== fallback) {
      target.style.setProperty(cssVar, fallback);
      restored.push(key);
    }
  }
  if (!parseHexColor(palette.background)) {
    target.style.setProperty('--bg-canvas', defaults.background);
    restored.push('background');
  }

  return { ...result, restored };
}

/**
 * Applies theme mode attribute (data-theme="light" | "dark") and optional semantic
 * token overrides onto root (defaults to document.documentElement), then enforces
 * the WCAG 4.5:1 dual-mode safety lock.
 */
export function applyThemeTokens(
  overrides?: Partial<SemanticPalette>,
  pref: ThemePreference = getThemePreference(),
  root?: HTMLElement,
): RuntimePaletteEnforcementResult {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  const resolved = resolveTheme(pref);

  if (target) {
    target.setAttribute('data-theme', resolved);
    // Clear stale inline semantic vars when switching modes unless explicitly overridden.
    for (const [, cssVar] of CSS_VAR_MAP) {
      target.style.removeProperty(cssVar);
    }
    if (overrides) {
      for (const [key, cssVar] of CSS_VAR_MAP) {
        const value = overrides[key];
        if (typeof value === 'string' && value.trim().length > 0) {
          target.style.setProperty(cssVar, value.trim());
        }
      }
    }
  }

  if (typeof document !== 'undefined' && target === document.documentElement) {
    void syncDesktopWindowTheme(resolved);
  }

  return enforceRuntimeSemanticPalette(target, resolved);
}
