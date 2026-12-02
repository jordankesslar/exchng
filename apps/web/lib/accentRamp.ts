'use client';

/**
 * The shader hero takes hex colours, but the theme is defined as raw HSL
 * channels on :root (`--primary: 42 78% 52%`). These helpers read those
 * variables at runtime and build a light → mid → dark → canvas ramp, so the
 * hero follows whichever accent and theme is active instead of hardcoding one.
 */

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lig = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) =>
    Math.round(255 * (lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Reads `--name` as three HSL channels, e.g. "42 78% 52%". */
function readHsl(name: string): [number, number, number] | null {
  if (typeof window === 'undefined') return null;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const parts = raw.replace(/%/g, '').split(/\s+/).map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return [parts[0]!, parts[1]!, parts[2]!];
}

export interface AccentRamp {
  bg: string;
  colors: string[];
}

/**
 * Four stops for the noise field plus the canvas colour behind it. `isDark`
 * only picks how far the stops travel — the hue always comes from the live
 * accent, so a blue or violet venue gets a blue or violet hero.
 */
export function accentRamp(isDark: boolean): AccentRamp {
  const primary = readHsl('--primary') ?? [42, 78, 52];
  const background = readHsl('--background') ?? (isDark ? [0, 0, 4] : [220, 18, 94]);
  const [h, s, l] = primary;

  const clampL = (v: number) => Math.max(2, Math.min(96, v));

  // The shader mixes the four stops in order with falling weights, and the
  // last one pulls hardest, so a dark final stop keeps the canvas black with
  // the accent reading as veins through it rather than washing the whole
  // panel pale. The centre bloom uses stop 1, which is why that one stays at
  // full accent lightness.
  return {
    bg: hslToHex(background[0], background[1], background[2]),
    colors: isDark
      ? [
          hslToHex(h, Math.min(100, s + 8), clampL(l - 30)),
          hslToHex(h, s, clampL(l)),
          hslToHex(h, Math.min(100, s + 10), clampL(8)),
          hslToHex(h, 40, clampL(3)),
        ]
      : [
          hslToHex(h, Math.max(20, s - 24), clampL(l + 36)),
          hslToHex(h, s, clampL(l + 12)),
          hslToHex(h, Math.max(16, s - 30), clampL(l + 40)),
          hslToHex(background[0], background[1], clampL(background[2] + 3)),
        ],
  };
}
