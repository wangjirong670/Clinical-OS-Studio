export interface SemanticPalette {
  background: string;
  pass: string;
  unverified: string;
  fail: string;
  pureClinical: string;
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
}

export const MIN_TEXT_CONTRAST_RATIO = 4.5;
export const MIN_SIGNAL_HUE_DISTANCE = 25;

export const DEFAULT_SEMANTIC_PALETTE: SemanticPalette = {
  background: '#F6F6F5',
  pass: '#166534',
  unverified: '#9A5B00',
  fail: '#B91C1C',
  pureClinical: '#57534E',
};

interface Rgb {
  r: number;
  g: number;
  b: number;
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

  const keys: Array<keyof SemanticPalette> = [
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
    };
  }

  const contrasts = {
    pass: contrastRatio(palette.pass, palette.background),
    unverified: contrastRatio(palette.unverified, palette.background),
    fail: contrastRatio(palette.fail, palette.background),
    pureClinical: contrastRatio(palette.pureClinical, palette.background),
  };

  for (const [role, ratio] of Object.entries(contrasts)) {
    if (ratio < MIN_TEXT_CONTRAST_RATIO) {
      errors.push(
        `Semantic color "${role}" contrast ${ratio.toFixed(2)}:1 is below ${MIN_TEXT_CONTRAST_RATIO}:1 on ${palette.background}`,
      );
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
  };
}
