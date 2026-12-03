'use client';

import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/**
 * A scannable QR code.
 *
 * Drawn as one SVG path rather than a canvas or a PNG for three reasons: it
 * stays sharp at any size and on any display, it needs no effect or ref to
 * paint, and it is one DOM node whatever the payload length.
 *
 * Used for deposit addresses and for TOTP enrolment URIs, so the label is a
 * prop: a screen reader announcing "deposit address" next to an authenticator
 * secret would be actively wrong.
 *
 * Error correction is set to M: enough redundancy that a phone still reads the
 * code through a smudged screen, without inflating the module count the way H
 * would on a long payload.
 */
export function QrCode({
  value,
  size = 168,
  label = 'QR code',
  className = '',
}: {
  value: string;
  /** Rendered edge length in CSS pixels. */
  size?: number;
  /** What the code encodes, announced to assistive technology. */
  label?: string;
  className?: string;
}) {
  const { path, extent } = useMemo(() => {
    if (!value) return { path: '', extent: 0 };
    try {
      const qr = qrcode(0, 'M');
      qr.addData(value);
      qr.make();

      const count = qr.getModuleCount();
      const quiet = 2; // modules of margin; the spec asks for 4, 2 is enough on screen
      const span = count + quiet * 2;

      // One path of 1×1 squares. A single path keeps the DOM to one node even
      // for a 50-module code, where a rect each would be 2500 elements.
      let d = '';
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) d += `M${col + quiet} ${row + quiet}h1v1h-1z`;
        }
      }
      return { path: d, extent: span };
    } catch {
      // A payload too long to encode must not take the whole screen down.
      return { path: '', extent: 0 };
    }
  }, [value]);

  if (!path) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-border bg-muted/40 text-[10px] text-muted-foreground ${className}`}
        style={{ width: size, height: size }}
      >
        No code
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${extent} ${extent}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      className={`rounded-xl bg-white p-1.5 ${className}`}
    >
      {/* Black on white regardless of theme: scanners expect that contrast, and
          a tinted code is the single most common reason one will not read. */}
      <rect width={extent} height={extent} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
