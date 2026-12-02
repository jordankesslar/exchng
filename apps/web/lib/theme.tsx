'use client';

import { useCallback, useEffect, useState } from 'react';

export type Accent = 'amber' | 'blue' | 'violet' | 'cyan' | 'slate';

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
  const [accent, setAccentState] = useState<Accent>('amber');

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

  const setAccent = useCallback((value: Accent) => {
    document.documentElement.setAttribute('data-accent', value);
    try {
      localStorage.setItem(ACCENT_KEY, value);
    } catch {
      /* ignore */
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
  const js = `(function(){try{
var t=localStorage.getItem('${THEME_KEY}');
if(t!=='light')document.documentElement.classList.add('dark');
var a=localStorage.getItem('${ACCENT_KEY}')||'amber';
document.documentElement.setAttribute('data-accent',a);
}catch(e){document.documentElement.classList.add('dark');document.documentElement.setAttribute('data-accent','amber');}})();`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}
