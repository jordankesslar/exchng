/**
 * The design system is defined as raw HSL channels on :root
 * (`--primary: 42 78% 52%`), while the operator picks brand colours as hex in
 * the staff console. These helpers bridge the two so a saved colour re-themes
 * the whole app — buttons, rings, charts and the shader hero all read the same
 * variables — without a rebuild.
 */

export interface Hsl {
  h: number;
  s: number;
  l: number;
}

const HEX = /^#?([0-9a-f]{6})$/i;

export function hexToHsl(hex: string): Hsl | null {
  const match = HEX.exec(hex.trim());
  if (!match) return null;
  const int = parseInt(match[1] as string, 16);
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h: round(h), s: round(s * 100), l: round(l * 100) };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** `"42 78% 52%"`, the shape the CSS variables expect. */
export function channels({ h, s, l }: Hsl): string {
  return `${h} ${s}% ${l}%`;
}

/**
 * Relative luminance of a hex colour, used only to decide whether text on top
 * of it should be black or white. The sRGB transfer function matters here: a
 * naive average picks white text on mid yellows, which fails contrast.
 */
export function luminance(hex: string): number {
  const match = HEX.exec(hex.trim());
  if (!match) return 0;
  const int = parseInt(match[1] as string, 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel((int >> 16) & 255) +
    0.7152 * channel((int >> 8) & 255) +
    0.0722 * channel(int & 255)
  );
}

/** Black or white, whichever reaches contrast on the given background. */
export function readableOn(hex: string): string {
  return luminance(hex) > 0.45 ? '0 0% 0%' : '0 0% 100%';
}

/**
 * The stylesheet a brand turns into.
 *
 * `:root:not([data-accent])` rather than a plain `:root` for two reasons: it
 * outranks the `.dark` block that also sets `--primary` (two simple selectors
 * beat one, whatever the source order), and it steps aside entirely when a
 * visitor has picked their own accent, so a personal choice still wins.
 */
export function brandCss(primaryColor: string, accentColor: string): string {
  const primary = hexToHsl(primaryColor);
  const accent = hexToHsl(accentColor);
  if (!primary) return '';

  const lines = [
    `--primary: ${channels(primary)}`,
    `--ring: ${channels(primary)}`,
    `--primary-foreground: ${readableOn(primaryColor)}`,
  ];
  if (accent) {
    lines.push(`--brand: ${channels(accent)}`);
    lines.push(`--brand-foreground: ${readableOn(accentColor)}`);
  }

  const primaryBlock = `${lines.join(';')};`;
  // The brand accent is independent of the primary hue, so it is not gated on
  // [data-accent]: a visitor's accent choice only ever re-tints the primary.
  const accentBlock = accent
    ? `:root{--brand: ${channels(accent)};--brand-foreground: ${readableOn(accentColor)};}`
    : '';

  return `${accentBlock}:root:not([data-accent]){${primaryBlock}}`;
}
