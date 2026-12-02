import { API_URL } from './config';
import type { Brand } from './types';

/**
 * Server-side read of the venue's brand, used by the root layout.
 *
 * Doing this on the server rather than only in the client is what makes a
 * rename take effect in the document title and in the first painted frame: the
 * colour variables ship inside the HTML, so there is no flash of the default
 * palette before the client fetch lands. The response is cached for 30 seconds,
 * which keeps the cost of a page view at roughly zero while still propagating a
 * change inside the same budget the API's own cache uses.
 */
export async function serverBrand(): Promise<Brand | null> {
  try {
    const res = await fetch(`${API_URL}/settings/public`, { next: { revalidate: 30 } });
    if (!res.ok) return null;
    const body = (await res.json()) as { brand: Brand };
    return body.brand ?? null;
  } catch {
    // The API being unreachable must not take the whole page down; the client
    // fetch retries and the defaults in globals.css stand in the meantime.
    return null;
  }
}
