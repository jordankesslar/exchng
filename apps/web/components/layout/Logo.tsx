'use client';

import { useSession } from '@/lib/session';

/**
 * The brand mark. The backend's /settings/public carries the white-label name,
 * so an operator renames the venue without a redeploy; until it answers we
 * show the initials of the configured fallback rather than a blank square.
 */
export function Logo({ size = 28 }: { size?: number }) {
  const { brand } = useSession();
  const initials = brand?.initials ?? 'EX';

  return (
    <span
      aria-hidden="true"
      className="flex items-center justify-center rounded-lg bg-primary font-bold tracking-tight text-primary-foreground"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {initials.slice(0, 2)}
    </span>
  );
}
