'use client';

import { useEffect } from 'react';
import { brandCss } from '@/lib/brandColor';
import { useSession } from '@/lib/session';

const STYLE_ID = 'brand-theme';

/**
 * Keeps the live brand on the document.
 *
 * The root layout already ships a server-rendered copy of this stylesheet, so
 * the first paint is correct. This component exists for the case the server
 * read missed and, more importantly, for the moment an operator saves new
 * colours: the settings event refreshes the brand in session state and the
 * variables are rewritten in place, with no reload and no rebuild.
 *
 * The document title and theme-colour follow the same rule, because a rename
 * that leaves the browser tab saying the old name reads as a half-applied
 * change.
 */
export function BrandTheme() {
  const { brand } = useSession();

  useEffect(() => {
    if (!brand) return;

    const css = brandCss(brand.primaryColor, brand.accentColor);
    if (css) {
      let node = document.getElementById(STYLE_ID);
      if (!node) {
        node = document.createElement('style');
        node.id = STYLE_ID;
        document.head.appendChild(node);
      }
      if (node.textContent !== css) node.textContent = css;
    }

    if (brand.name) {
      const suffix = ' — Trading terminal';
      const current = document.title;
      // Page-level titles win; only the shell default is rewritten.
      if (!current || current.endsWith(suffix) || current === brand.name) {
        document.title = `${brand.name}${suffix}`;
      }
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', brand.primaryColor);
  }, [brand]);

  return null;
}
