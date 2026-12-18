export const API_BASE_URL = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000';
const API_BASE = API_BASE_URL;

// Access token stored in module scope — never in localStorage
let accessToken: string | null = null;

export const getAccessToken = (): string | null => accessToken;
export const setAccessToken = (token: string | null): void => {
  accessToken = token;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiErrorBody {
  error?: {
    message?: string;
    code?: string;
    details?: Record<string, unknown>;
  };
  message?: string;
}

async function parseError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody = {};
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    // ignore
  }
  const message = body.error?.message ?? body.message ?? res.statusText ?? 'Unknown error';
  const code = body.error?.code;
  return new ApiError(res.status, message, code, body.error?.details);
}

// Only these backend codes (middleware/auth.ts) mean "session expired". Any other 401 is a business
// error (e.g. CODE_EXCHANGE_FAILED) and must be propagated, never retried. Reads a clone so the
// original body stays available for parseError.
async function isSessionExpired(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as ApiErrorBody;
    const code = body.error?.code;
    return code === 'UNAUTHORIZED' || code === 'INVALID_TOKEN';
  } catch {
    return false;
  }
}

/** Body of POST /api/auth/refresh. `user` is typed by AuthContext (AuthUser), which owns that shape. */
export interface RefreshPayload {
  accessToken: string;
  user: unknown;
}

/**
 * web-61b: a refresh failure that says nothing about the session (429 rate limit, 5xx, network error).
 * It never closes the session: the token and user stay, and the caller retries with REFRESH_RETRY_DELAYS_MS.
 * Only the 401s close it (TOKEN_REUSE, TOKEN_EXPIRED, INVALID_REFRESH_TOKEN, TOKEN_ROTATED after its retry).
 */
export function isTransientRefreshError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 429 || err.status >= 500;
}

/** Growing waits between retries of a transient refresh failure; the last one repeats. */
export const REFRESH_RETRY_DELAYS_MS = [5_000, 15_000, 60_000] as const;

export function refreshRetryDelay(attempt: number): number {
  const i = Math.min(Math.max(attempt, 0), REFRESH_RETRY_DELAYS_MS.length - 1);
  return REFRESH_RETRY_DELAYS_MS[i]!;
}

/** Wait before retrying a refresh that lost the race (TOKEN_ROTATED): the winner's Set-Cookie lands first. */
export const ROTATED_RETRY_DELAY_MS = 300;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type SleepLike = (ms: number) => Promise<void>;

const defaultSleep: SleepLike = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Builds the single-flight refresh used by every path that renews the session (mount, 14-min timer,
 * refreshUser and the 401 retry). While one refresh is in flight, every caller gets the same promise:
 * the API rotates the refresh token, so two parallel calls with the same cookie always make one lose.
 *
 * A 401 TOKEN_ROTATED means another tab or call already rotated this cookie less than 10 s ago (see
 * rejectUsedRefreshToken in apps/api auth.service.ts). The browser then already holds the winner's new
 * cookie, so it retries exactly once. Any other failure (TOKEN_REUSE, TOKEN_EXPIRED,
 * INVALID_REFRESH_TOKEN) rejects and callers close the session as before; 429/5xx/network reject too,
 * but keep the token (isTransientRefreshError) and callers retry instead of closing.
 * Exported as a factory so the test can inject fetch and sleep.
 */
export function createRefresher(
  fetchImpl: FetchLike,
  baseUrl: string,
  onToken: (token: string | null) => void,
  sleep: SleepLike = defaultSleep
): () => Promise<RefreshPayload> {
  let inFlight: Promise<RefreshPayload> | null = null;

  const once = async (): Promise<RefreshPayload> => {
    const res = await fetchImpl(`${baseUrl}/api/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (!res.ok) throw await parseError(res);
    return (await res.json()) as RefreshPayload;
  };

  const run = async (): Promise<RefreshPayload> => {
    try {
      let data: RefreshPayload;
      try {
        data = await once();
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401 || err.code !== 'TOKEN_ROTATED') throw err;
        await sleep(ROTATED_RETRY_DELAY_MS);
        data = await once();
      }
      onToken(data.accessToken);
      return data;
    } catch (err) {
      // A transient failure keeps the current token (it may still be valid for a few minutes)
      if (!isTransientRefreshError(err)) onToken(null);
      throw err;
    }
  };

  return () => {
    if (!inFlight) {
      inFlight = run().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  };
}

/** The only way the web app renews its session. */
export const refreshSession = createRefresher(
  (input, init) => fetch(input, init),
  API_BASE,
  (token) => {
    accessToken = token;
  }
);

/** 'ok' = renewed; 'transient' = 429/5xx/network, the session stays; 'expired' = the session is closed. */
async function tryRefresh(): Promise<'ok' | 'transient' | 'expired'> {
  try {
    await refreshSession();
    return 'ok';
  } catch (err) {
    return isTransientRefreshError(err) ? 'transient' : 'expired';
  }
}

/** The request could not be retried because the refresh failed for a transient reason. */
function transientSessionError(): ApiError {
  return new ApiError(503, 'Session could not be renewed right now', 'SESSION_RENEW_FAILED');
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retried = false
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !retried && (await isSessionExpired(res))) {
    // Don't attempt refresh for auth endpoints — their 401s mean "invalid credentials", not "expired session"
    const isAuthEndpoint = path.startsWith('/api/auth/');
    if (!isAuthEndpoint) {
      const refreshed = await tryRefresh();
      if (refreshed === 'ok') {
        return request<T>(path, options, true);
      }
      if (refreshed === 'transient') throw transientSessionError();
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard')) {
        window.location.href = '/login';
      }
      throw new ApiError(401, 'Session expired');
    }
    // For auth endpoints, propagate the actual backend error
    throw await parseError(res);
  }

  if (!res.ok) {
    const err = await parseError(res);
    if (res.status === 403 && err.code === 'ORG_SUSPENDED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('org:suspended', { detail: { byAdmin: err.details?.['byAdmin'] === true } }));
    }
    throw err;
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

export interface DownloadResult {
  blob: Blob;
  // From Content-Disposition; null when the header is missing or not exposed by CORS
  filename: string | null;
}

// Authenticated binary download (a plain browser navigation cannot send the in-memory access token)
async function download(path: string, retried = false): Promise<DownloadResult> {
  const headers: Record<string, string> = {};
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !retried && (await isSessionExpired(res))) {
    const refreshed = await tryRefresh();
    if (refreshed === 'ok') return download(path, true);
    if (refreshed === 'transient') throw transientSessionError();
    throw new ApiError(401, 'Session expired');
  }
  if (!res.ok) throw await parseError(res);

  const disposition = res.headers.get('Content-Disposition');
  const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
  return { blob: await res.blob(), filename: match?.[1] ?? null };
}

export const api = {
  download,
  get: <T>(path: string) => request<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body !== undefined ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'DELETE', body: body !== undefined ? JSON.stringify(body) : undefined }),
  upload: <T>(path: string, formData: FormData) => {
    // Don't set Content-Type — browser sets it with boundary for multipart
    const headers: Record<string, string> = {};
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
    return fetch(`${API_BASE}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: formData,
    }).then(async (res) => {
      if (res.status === 401 && (await isSessionExpired(res))) {
        const refreshed = await tryRefresh();
        if (refreshed === 'transient') throw transientSessionError();
        if (refreshed === 'ok') {
          const headers2: Record<string, string> = {};
          if (accessToken) headers2['Authorization'] = `Bearer ${accessToken}`;
          return fetch(`${API_BASE}${path}`, {
            method: 'POST',
            credentials: 'include',
            headers: headers2,
            body: formData,
          }).then(async (r) => {
            if (!r.ok) throw await parseError(r);
            return r.json() as Promise<T>;
          });
        }
        throw new ApiError(401, 'Session expired');
      }
      if (!res.ok) throw await parseError(res);
      return res.json() as Promise<T>;
    });
  },
};
