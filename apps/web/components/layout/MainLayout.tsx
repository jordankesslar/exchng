'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Moon, Sun, LogOut, Loader2, Settings } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NAV_ITEMS } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { onAdminSession } from '@/lib/adminApi';
import { useTheme } from '@/lib/theme';
import { Logo } from './Logo';
import { BottomNavigation } from './BottomNavigation';
import { NotificationBell } from './NotificationBell';
import { PriceTickerStrip } from './PriceTickerStrip';
import { AuthView } from '../AuthView';
import { SupportLauncher } from '../SupportLauncher';

/**
 * The app shell. One surface carries the tape, the navigation and the session
 * controls, so every page below it only renders its own content.
 *
 * Authentication is enforced here rather than per page: an unauthenticated
 * visitor gets the sign-in screen with no chrome at all, which also keeps the
 * tape from opening a socket nobody is watching.
 */
export function MainLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { ready, me, brand, logout } = useSession();
  const { isDark, toggle } = useTheme();
  const [staff, setStaff] = useState(false);

  // The link appears only while a staff session is actually open — that is,
  // after signing in at /admin — not merely because the account is allowlisted.
  // Until then an operator browses the venue exactly as a trader does, with no
  // extra tab in the bar. Hiding it is presentation only; /admin still proves
  // access on its own, and a reload drops the staff token by design.
  useEffect(() => onAdminSession(setStaff), []);

  // The staff console renders its own chrome.
  if (pathname.startsWith('/admin')) return <>{children}</>;

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading" />
      </div>
    );
  }

  if (!me) return <AuthView />;

  const name = brand?.name ?? 'Exchange';

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PriceTickerStrip />

      {/* Desktop top bar */}
      <nav className="safe-top sticky top-0 z-50 hidden h-16 items-center justify-between border-b border-border bg-background/85 px-6 backdrop-blur-xl lg:flex">
        <Link href="/" className="group flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-border bg-card transition-colors duration-200 group-hover:border-primary/40">
            <Logo size={26} />
          </span>
          <span className="text-xl font-bold tracking-tight text-foreground transition-colors duration-200 group-hover:text-primary">
            {name}
          </span>
        </Link>

        <div className="flex items-center gap-1">
          {NAV_ITEMS.map(({ key, path, label, icon: Icon }) => {
            const active = pathname === path;
            return (
              <Link
                key={key}
                href={path}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-medium transition-all duration-200 ${
                  active
                    ? 'animate-in fade-in zoom-in-95 bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            );
          })}

          {staff && (
            <Link
              href="/admin"
              className="flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-medium text-muted-foreground transition-all duration-200 hover:bg-muted hover:text-foreground"
            >
              <Settings className="h-4 w-4" />
              Admin
            </Link>
          )}

          <span className="mx-2 h-6 w-px bg-border" />

          <NotificationBell />
          <button
            onClick={toggle}
            className="rounded-xl p-2.5 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          <button
            onClick={() => void logout()}
            className="rounded-xl p-2.5 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
            aria-label="Sign out"
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>
      </nav>

      {/* Mobile top bar */}
      <div className="safe-top sticky top-0 z-50 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur-xl lg:hidden">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl border border-border bg-card">
            <Logo size={22} />
          </span>
          <span className="text-base font-bold tracking-tight text-foreground">{name}</span>
        </Link>
        <div className="flex items-center gap-1">
          {staff && (
            <Link
              href="/admin"
              aria-label="Staff console"
              className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Settings className="h-5 w-5" />
            </Link>
          )}
          <NotificationBell compact />
          <button
            onClick={toggle}
            className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          <button
            onClick={() => void logout()}
            className="rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Sign out"
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* The tab bar is fixed, so content reserves its height plus the home
          indicator rather than scrolling underneath it. */}
      <main
        className="lg:pb-0"
        style={{ paddingBottom: 'calc(4rem + env(safe-area-inset-bottom, 0px))' }}
      >
        {children}
      </main>

      <SupportLauncher />
      <BottomNavigation />
    </div>
  );
}
