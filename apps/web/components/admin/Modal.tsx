'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/**
 * A centred overlay panel. Escape closes it, the backdrop closes it, focus
 * moves inside on open and the page behind stops scrolling — the parts a
 * hand-rolled dialog usually skips and a keyboard user immediately misses.
 */
export function Modal({
  title,
  subtitle,
  onClose,
  header,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** Extra controls rendered under the title, inside the sticky header. */
  header?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`animate-in fade-in zoom-in-95 my-auto w-full overflow-hidden rounded-3xl border border-border bg-card shadow-2xl outline-none ${
          wide ? 'max-w-5xl' : 'max-w-2xl'
        }`}
      >
        <header className="sticky top-0 z-10 border-b border-border bg-card/95 px-5 py-4 backdrop-blur">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold tracking-tight text-foreground">
                {title}
              </h2>
              {subtitle && (
                <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
              )}
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="shrink-0 rounded-xl p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>
          {header}
        </header>

        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
