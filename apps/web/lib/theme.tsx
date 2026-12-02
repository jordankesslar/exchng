'use client';

import { useCallback, useEffect, useState } from 'react';

/** `brand` means "no personal override" — the operator's colour is used. */
export type Accent = 'brand' | 'amber' | 'blue' | 'violet' | 'cyan' | 'slate';

const THEME_KEY = 'exchange-theme';
const ACCENT_KEY = 'exchange-accent';

/**
 * Dark is the default for a trading terminal, so an unset preference means
 * dark rather than following the OS. The class is applied by an inline script
 * in the document head (see ThemeScript) to avoid a light flash on first
 * paint; this hook only keeps React in step with it.
 */
export function useTheme() {
  const [isDark, setIsDark] = useState(true);
  const [accent, setAccentState] = useState<Accent>('brand');

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
    const current = document.documentElement.getAttribute('data-accent');
    if (current) setAccentState(current as Accent);
  }, []);

  const toggle = useCallback(() => {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
    } catch {
      /* private mode — the choice simply does not persist */
    }
    setIsDark(next);
  }, []);

  // Choosing `brand` clears the attribute rather than setting it, which is what
  // lets the operator's brand colour (injected as :root:not([data-accent]))
  // apply again.
  const setAccent = useCallback((value: Accent) => {
    if (value === 'brand') {
      document.documentElement.removeAttribute('data-accent');
      try {
        localStorage.removeItem(ACCENT_KEY);
      } catch {
        /* ignore */
      }
    } else {
      document.documentElement.setAttribute('data-accent', value);
      try {
        localStorage.setItem(ACCENT_KEY, value);
      } catch {
        /* ignore */
      }
    }
    setAccentState(value);
  }, []);

  return { isDark, toggle, accent, setAccent };
}

/**
 * Runs before first paint, so the stored theme is on <html> by the time the
 * browser computes styles. Without this the page flashes light then repaints.
 */
export function ThemeScript() {
  // No default accent: the attribute is only set when the visitor picked one,
  // because its absence is what hands the hue to the operator's brand colour.
  const js = `(function(){try{
var t=localStorage.getItem('${THEME_KEY}');
if(t!=='light')document.documentElement.classList.add('dark');
var a=localStorage.getItem('${ACCENT_KEY}');
if(a)document.documentElement.setAttribute('data-accent',a);
}catch(e){document.documentElement.classList.add('dark');}})();`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}
