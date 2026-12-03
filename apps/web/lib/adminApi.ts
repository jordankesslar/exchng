import { API_URL } from './config';
import { ApiError, getToken } from './api';

/**
 * Staff API client, deliberately separate from the trader one.
 *
 * The admin token is signed with a different secret and is held only in memory
 * here, so a reload requires signing in again. That is the intended behaviour
 * for a staff console — nothing persists it to storage.
 */

let adminToken: string | null = null;
let adminRole: string | null = null;
let adminEmail: string | null = null;

/**
 * Listeners on the staff session.
 *
 * The trader shell shows its Admin link only while a staff session is actually
 * open, not merely when the account could open one, so it has to be told when
 * that changes. Module state is enough because the console and the shell are
 * the same single-page app; a reload clears the token on purpose and the link
 * disappears with it.
 */
const adminListeners = new Set<(active: boolean) => void>();

function announce(): void {
  const active = adminToken !== null;
  for (const fn of adminListeners) fn(active);
}

export function adminSession() {
  return { token: adminToken, role: adminRole, email: adminEmail };
}

/** Whether a staff token is held right now. */
export function adminActive(): boolean {
  return adminToken !== null;
}

export function onAdminSession(fn: (active: boolean) => void): () => void {
  adminListeners.add(fn);
  fn(adminToken !== null);
  return () => adminListeners.delete(fn);
}

export function clearAdmin(): void {
  adminToken = null;
  adminRole = null;
  adminEmail = null;
  announce();
}

async function parseError(res: Response): Promise<ApiError> {
  let code = `HTTP_${res.status}`;
  try {
    const body = (await res.json()) as { code?: string };
    if (body.code) code = body.code;
  } catch {
    /* no body */
  }
  return new ApiError(res.status, code);
}

async function request<T>(
  path: string,
  init?: { method?: string; body?: unknown; as?: 'json' | 'blob' },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  if (init?.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, {
    method: init?.method ?? 'GET',
    headers,
    credentials: 'include',
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  if (init?.as === 'blob') return (await res.blob()) as T;
  return (await res.json()) as T;
}

export const adminApi = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  /**
   * Binary content as a Blob. The admin token is held in memory only, so an
   * `<img src>` to a guarded endpoint would arrive unauthenticated.
   */
  blob: (path: string) => request<Blob>(path, { as: 'blob' }),
};

export async function adminLogin(email: string, password: string, totp: string): Promise<void> {
  const res = await fetch(`${API_URL}/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password, totp }),
  });
  if (!res.ok) throw await parseError(res);
  const body = (await res.json()) as { accessToken: string; role: string; email: string };
  adminToken = body.accessToken;
  adminRole = body.role;
  adminEmail = body.email;
  announce();
}

/**
 * Trade the signed-in trader session for a staff token.
 *
 * This is the single sign-in path: when ADMIN_EMAILS lists the address, staff
 * sign in once on the trader app and the console accepts them. It resolves
 * false rather than throwing when the account simply is not staff, since that
 * is the ordinary case for every other visitor.
 */
export async function adminElevate(): Promise<boolean> {
  const traderToken = getToken();
  if (!traderToken) return false;
  try {
    const res = await fetch(`${API_URL}/admin/auth/elevate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}` },
      credentials: 'include',
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { accessToken: string; role: string; email: string };
    adminToken = body.accessToken;
    adminRole = body.role;
    adminEmail = body.email;
    announce();
    return true;
  } catch {
    return false;
  }
}

/** Whether the signed-in trader may open the console, for showing the link. */
export async function adminEligible(): Promise<boolean> {
  const traderToken = getToken();
  if (!traderToken) return false;
  try {
    const res = await fetch(`${API_URL}/admin/auth/eligible`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${traderToken}` },
      credentials: 'include',
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { eligible: boolean };
    return Boolean(body.eligible);
  } catch {
    return false;
  }
}

export async function adminLogout(): Promise<void> {
  try {
    await fetch(`${API_URL}/admin/auth/logout`, { method: 'POST', credentials: 'include' });
  } catch {
    /* ignore */
  }
  clearAdmin();
}
