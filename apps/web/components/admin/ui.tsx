'use client';

import { Info, Loader2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/* Shared chrome for the staff forms. Every panel validates against the same
   zod contracts the API enforces, so the inputs below carry the same limits
   rather than discovering them by rejection. */

export const card = 'rounded-2xl border border-border bg-card shadow-sm';
export const inputCls =
  'w-full rounded-xl border border-border bg-input/40 px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60';
export const ghostBtn =
  'rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground disabled:opacity-50';
export const primaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50';
export const dangerBtn =
  'inline-flex items-center justify-center gap-2 rounded-2xl bg-danger px-5 py-2.5 text-sm font-semibold text-danger-foreground transition-colors hover:bg-danger/90 disabled:opacity-50';

/**
 * The explain-this button.
 *
 * Every control in the console gets one, because a staff console is operated by
 * people who did not build it: a field called "Implicit TLS" or "House account"
 * is unguessable, and a wrong guess here moves somebody's money. The text is a
 * popover rather than a permanent caption so a dense form stays scannable, and
 * it opens on click rather than hover so it works on a tablet too.
 */
export function InfoTip({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span ref={box} className="relative inline-flex align-middle">
      <button
        type="button"
        onClick={(e) => {
          // Info buttons sit inside <label>, whose click would focus the input
          // and swallow the toggle.
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={label ? `About ${label}` : 'More information'}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        className={`flex h-4 w-4 items-center justify-center rounded-full border transition-colors ${
          open
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-border text-muted-foreground hover:border-primary/50 hover:text-primary'
        }`}
      >
        <Info size={10} strokeWidth={2.5} />
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute left-1/2 top-full z-[70] mt-1.5 w-60 -translate-x-1/2 rounded-xl border border-border bg-popover px-3 py-2 text-[11px] font-normal normal-case leading-relaxed tracking-normal text-popover-foreground shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  );
}

export function Section({
  title,
  hint,
  children,
  actions,
}: {
  title: string;
  /** Rendered behind an info button next to the heading. */
  hint?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className={`${card} p-4`}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {hint && <InfoTip text={hint} label={title} />}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  /** Rendered behind an info button next to the label. */
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {label}
        {hint && <InfoTip text={hint} label={label} />}
      </span>
      {children}
    </label>
  );
}

export function Text({
  value,
  onChange,
  placeholder,
  mono,
  maxLength,
  type = 'text',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  maxLength?: number;
  type?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputCls} ${mono ? 'font-mono tabular-nums' : ''}`}
    />
  );
}

export function Num({
  value,
  onChange,
  min,
  max,
  placeholder,
}: {
  value: number | string;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  return (
    <input
      inputMode="numeric"
      value={String(value)}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
      aria-valuemin={min}
      aria-valuemax={max}
      className={`${inputCls} font-mono tabular-nums`}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-border bg-background/40 px-3 py-2.5">
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          {label}
          {hint && <InfoTip text={hint} label={label} />}
        </span>
      </span>
      <span
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-primary' : 'bg-muted'
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-background transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
      />
    </label>
  );
}

export function Pills({
  options,
  value,
  onChange,
}: {
  options: readonly string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
            value === o
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          {o.replace(/_/g, ' ')}
        </button>
      ))}
    </div>
  );
}

export function Status({ message }: { message: string }) {
  if (!message) return null;
  const bad = /^(failed|could not|error)/i.test(message);
  return (
    <p
      role={bad ? 'alert' : 'status'}
      className={`text-xs font-medium ${bad ? 'text-danger' : 'text-success'}`}
    >
      {message}
    </p>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  );
}
