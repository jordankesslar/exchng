'use client';

/**
 * A ring that drains as the contract runs. The label sits inside it, so the
 * time left and the outcome occupy one spot on the card instead of two.
 */
export function CountdownRing({
  fraction,
  label,
  state,
  size = 54,
}: {
  /** Share of the contract still to run, 1 at open and 0 at expiry. */
  fraction: number;
  label: string;
  state: 'open' | 'won' | 'lost';
  size?: number;
}) {
  const stroke = 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, fraction));
  const color =
    state === 'won' ? 'hsl(var(--success))' : state === 'lost' ? 'hsl(var(--danger))' : 'hsl(var(--primary))';

  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="hsl(var(--border))"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={state === 'open' ? c * (1 - clamped) : 0}
          style={{ transition: 'stroke-dashoffset 250ms linear' }}
        />
      </svg>
      <span
        className="absolute font-mono text-[11px] font-semibold tabular-nums"
        style={{ color: state === 'open' ? 'hsl(var(--foreground))' : color }}
      >
        {label}
      </span>
    </span>
  );
}
