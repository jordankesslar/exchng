import { API_URL } from './config';

// The access token lives only in memory, as the backend intends: a short-lived
// JWT held in JS, with the rotating refresh token in an HttpOnly cookie scoped
// to /auth. A page reload recovers the session by calling /auth/refresh.

let accessToken: string | null = null;
const listeners = new Set<(token: string | null) => void>();

export function getToken(): string | null {
  return accessToken;
}

export function setToken(token: string | null): void {
  accessToken = token;
  for (const fn of listeners) fn(token);
}

export function onTokenChange(fn: (token: string | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let code = `HTTP_${res.status}`;
  let message: string | undefined;
  try {
    const body = (await res.json()) as { code?: string; message?: string };
    if (body.code) code = body.code;
    if (body.message) message = body.message;
  } catch {
    /* no body */
  }
  return new ApiError(res.status, code, message);
}

async function refresh(): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { accessToken: string };
    setToken(body.accessToken);
    return true;
  } catch {
    return false;
  }
}

export async function tryRestoreSession(): Promise<boolean> {
  return refresh();
}

type Options = {
  method?: string;
  body?: unknown;
  retry?: boolean;
};

async function request<T>(path: string, opts: Options = {}): Promise<T> {
  const { method = 'GET', body, retry = true } = opts;
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && retry) {
    const ok = await refresh();
    if (ok) return request<T>(path, { ...opts, retry: false });
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

export async function login(email: string, password: string, totp?: string): Promise<void> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    // totp is omitted rather than sent empty: the contract validates it as six
    // digits when present, so an empty string would fail before the password
    // is even checked.
    body: JSON.stringify({
      email,
      password,
      deviceName: 'Web terminal',
      ...(totp && totp.length === 6 ? { totp } : {}),
    }),
  });
  if (!res.ok) throw await parseError(res);
  const body = (await res.json()) as { accessToken: string };
  setToken(body.accessToken);
}

export async function logout(): Promise<void> {
  try {
    await request('/auth/logout', { method: 'POST', retry: false });
  } catch {
    /* ignore */
  }
  setToken(null);
}
