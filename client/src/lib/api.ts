import { clearPlatformView } from './platformView.js';

const TOKEN_KEY = 'devs_erp_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t: string | null) => {
  if (t !== getToken()) { cache.clear(); pending.clear(); }
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* sin almacenamiento */ }
};

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.headers.get('X-Truncated') === 'true') console.warn(`[api] ${path} returned a truncated collection (${res.headers.get('X-Total-Count')} total)`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) {
      setToken(null);
      try { clearPlatformView(sessionStorage); } catch { /* storage unavailable */ }
      window.location.href = '/login';
    }
    throw new ApiError(res.status, data.error || 'Ocurrió un error inesperado.', data.code);
  }
  return data as T;
}

const cachedPrefixes = ['/taxes', '/retentions', '/number-templates', '/warehouses', '/cost-centers', '/price-lists', '/bank-accounts', '/expense-categories', '/item-categories', '/accounts', '/subscription', '/tours', '/legal/status'];
const cache = new Map<string, { value: unknown; at: number }>();
const pending = new Map<string, Promise<unknown>>();
const cachedPath = (p: string) => cachedPrefixes.some((prefix) => p === prefix || p.startsWith(`${prefix}?`));
const cachedRequest = <T,>(p: string): Promise<T> => {
  if (!cachedPath(p)) return request<T>('GET', p);
  const token = getToken();
  const key = `${token || 'anonymous'}:${p}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return Promise.resolve(hit.value as T);
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const stale = hit?.value;
  const load = request<T>('GET', p).then((value) => { if (getToken() === token) cache.set(key, { value, at: Date.now() }); return value; })
    .catch((error) => { if (stale !== undefined) return stale as T; throw error; }).finally(() => pending.delete(key));
  pending.set(key, load);
  return load;
};
const invalidateCache = () => cache.clear();

export const api = {
  get: <T = any>(p: string) => cachedRequest<T>(p),
  getPage: async <T = any>(p: string): Promise<{ rows: T[]; total: number }> => {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`/api${p}`, { headers });
    if (res.headers.get('X-Truncated') === 'true') console.warn(`[api] ${p} returned a truncated collection (${res.headers.get('X-Total-Count')} total)`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error || 'Ocurrió un error inesperado.', data.code);
    return { rows: data as T[], total: Number(res.headers.get('X-Total-Count') || 0) };
  },
  post: <T = any>(p: string, b?: unknown, options?: { idempotencyKey?: string }) => { invalidateCache(); return request<T>('POST', p, b ?? {}, options?.idempotencyKey); },
  put: <T = any>(p: string, b?: unknown) => { invalidateCache(); return request<T>('PUT', p, b ?? {}); },
  del: <T = any>(p: string) => { invalidateCache(); return request<T>('DELETE', p); },
};

export const newIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
};

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
