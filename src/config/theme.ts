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

export const DEFAULT_SEMANTIC_PALETTE: SemanticPalette = {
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

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Rgba extends Rgb {
  a: number;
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
 * Enforces minimum WCAG 4.5:1 text contrast on paper background and
 * hue distinguishability among PASS / UNVERIFIED / FAIL semantic colors.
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
 * Runtime safety lock for Layer 1 white-label themes.
 * Reads computed semantic CSS tokens from root (defaults to document.documentElement),
 * verifies WCAG 4.5:1 contrast on both canvas and tinted chip surfaces plus hue separation,
 * and restores safe default tokens if any check fails.
 */
export function enforceRuntimeSemanticPalette(
  root?: HTMLElement,
): RuntimePaletteEnforcementResult {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  if (!target || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    const base = validateSemanticPalette(DEFAULT_SEMANTIC_PALETTE);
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
    background: readVar('--bg-canvas', DEFAULT_SEMANTIC_PALETTE.background),
    pass: readVar('--color-pass', DEFAULT_SEMANTIC_PALETTE.pass),
    unverified: readVar('--color-unverified', DEFAULT_SEMANTIC_PALETTE.unverified),
    fail: readVar('--color-fail', DEFAULT_SEMANTIC_PALETTE.fail),
    pureClinical: readVar('--color-pure', DEFAULT_SEMANTIC_PALETTE.pureClinical),
    passBg: readVar('--color-pass-bg', DEFAULT_SEMANTIC_PALETTE.passBg!),
    unverifiedBg: readVar('--color-unverified-bg', DEFAULT_SEMANTIC_PALETTE.unverifiedBg!),
    failBg: readVar('--color-fail-bg', DEFAULT_SEMANTIC_PALETTE.failBg!),
    pureClinicalBg: readVar('--color-pure-bg', DEFAULT_SEMANTIC_PALETTE.pureClinicalBg!),
  };

  const result = validateSemanticPalette(palette);
  if (result.valid) {
    return { ...result, restored: [] };
  }

  const restored: Array<keyof SemanticPalette> = [];
  for (const [key, cssVar] of CSS_VAR_MAP) {
    if (key === 'background') continue;
    const fallback = DEFAULT_SEMANTIC_PALETTE[key];
    if (fallback !== undefined && palette[key] !== fallback) {
      target.style.setProperty(cssVar, fallback);
      restored.push(key);
    }
  }
  if (!parseHexColor(palette.background)) {
    target.style.setProperty('--bg-canvas', DEFAULT_SEMANTIC_PALETTE.background);
    restored.push('background');
  }

  return { ...result, restored };
}
