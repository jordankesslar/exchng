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
  /** `blob` for binary endpoints such as a KYC document image. */
  as?: 'json' | 'blob';
};

async function request<T>(path: string, opts: Options = {}): Promise<T> {
  const { method = 'GET', body, retry = true, as = 'json' } = opts;
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  // FormData must be passed through untouched: the browser writes its own
  // Content-Type with the multipart boundary, and setting one by hand makes
  // the body unparseable on the server.
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
  });

  if (res.status === 401 && retry) {
    const ok = await refresh();
    if (ok) return request<T>(path, { ...opts, retry: false });
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  if (as === 'blob') return (await res.blob()) as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  /** Multipart POST, for file uploads. */
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', body: form }),
  /**
   * Fetch binary content as a Blob.
   *
   * Needed because the access token lives in memory, so an `<img src>` to a
   * protected endpoint carries no Authorization header and gets a 401. The
   * caller turns this into an object URL and revokes it when done.
   */
  blob: (path: string) => request<Blob>(path, { as: 'blob' }),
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
