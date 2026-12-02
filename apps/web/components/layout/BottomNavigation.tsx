'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_ITEMS } from '@/lib/nav';

/**
 * The mobile tab bar. It scrolls horizontally rather than collapsing items
 * into a "more" menu, so every destination stays one tap away — the thing that
 * makes a web app feel like an installed one.
 *
 * Staff tools are deliberately absent: the admin console authenticates against
 * a separate token, so a trader session can never know whether to offer it.
 */
export function BottomNavigation() {
  const pathname = usePathname();

  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background lg:hidden">
      <div className="scrollbar-hide flex h-16 items-center overflow-x-auto">
        <div className="flex h-full min-w-max">
          {NAV_ITEMS.map(({ key, path, label, icon: Icon }) => {
            const active = pathname === path;
            return (
              <Link
                key={key}
                href={path}
                aria-current={active ? 'page' : undefined}
                className={`flex h-full flex-col items-center justify-center gap-1 px-2.5 transition-colors duration-200 ${
                  active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span
                  key={active ? 'on' : 'off'}
                  className={`flex items-center justify-center rounded-2xl px-3.5 py-1 transition-all duration-200 ${
                    active ? 'animate-in zoom-in-90 fade-in bg-primary/10' : ''
                  }`}
                >
                  <Icon size={18} />
                </span>
                <span className="text-[11px] font-medium">{label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
