export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

let unauthorizedHandler = () => {};

async function request(method, path, { query, body, keepalive = false } = {}) {
  let url = path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    const s = qs.toString();
    if (s) url += `?${s}`;
  }
  const init = { method, credentials: 'same-origin', headers: {}, keepalive };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('Network error', 'network', 0);
  }
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch { /* not json */ }
    const err = new ApiError(data.error || `Request failed (${res.status})`, data.code || 'upstream_error', res.status);
    if (res.status === 401 && path !== '/api/auth/login') unauthorizedHandler(err);
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

const enc = encodeURIComponent;

export const api = {
  get: (path, query) => request('GET', path, { query }),
  post: (path, body) => request('POST', path, { body }),
  set onUnauthorized(fn) { unauthorizedHandler = fn; },
  authStatus: () => request('GET', '/api/auth/status'),
  login: (pin) => request('POST', '/api/auth/login', { body: { pin } }),
  logout: () => request('POST', '/api/auth/logout'),
  providers: () => request('GET', '/api/providers'),
  feed: (p, pageToken) => request('GET', `/api/p/${enc(p)}/feed`, { query: { pageToken } }),
  subscriptions: (p, pageToken) => request('GET', `/api/p/${enc(p)}/subscriptions`, { query: { pageToken } }),
  channel: (p, id, pageToken) => request('GET', `/api/p/${enc(p)}/channel/${enc(id)}`, { query: { pageToken } }),
  search: (p, q, pageToken) => request('GET', `/api/p/${enc(p)}/search`, { query: { q, pageToken } }),
  resolve: (p, id, q, audio) => request('GET', `/api/p/${enc(p)}/resolve/${enc(id)}`, { query: { q, audio } }),
  segments: (p, id) => request('GET', `/api/p/${enc(p)}/segments/${enc(id)}`),
  progress: (p, body) => request('POST', `/api/p/${enc(p)}/progress`, { body, keepalive: body.event === 'stop' }),
  disconnectYouTube: () => request('POST', '/api/youtube/disconnect'),
  jellyfinLogin: (body) => request('POST', '/api/jellyfin/login', { body }),
  disconnectJellyfin: () => request('POST', '/api/jellyfin/disconnect'),
};
