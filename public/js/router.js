// Hash router. parseHash is pure so it can be unit-tested in Node.
const ROUTES = {
  feed: [],
  subs: [],
  channel: ['id'],
  search: [],
  history: [],
  settings: [],
  watch: ['provider', 'id'],
};

export function parseHash(hash = '') {
  const raw = String(hash).replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
  const name = segs[0] && Object.hasOwn(ROUTES, segs[0]) ? segs[0] : 'feed';
  const params = {};
  if (name === segs[0]) {
    ROUTES[name].forEach((key, i) => {
      if (segs[i + 1] === undefined) return;
      params[key] = segs[i + 1];
    });
  }
  const query = {};
  for (const [k, v] of new URLSearchParams(queryPart)) query[k] = v;
  // A route missing a required param falls back to the feed.
  if (ROUTES[name].some((k) => params[k] === undefined)) return { name: 'feed', params: {}, query: {} };
  return { name, params, query };
}

export function navigate(path) {
  const target = path.startsWith('#') ? path : `#${path}`;
  if (location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = target;
}

export function startRouter(onRoute) {
  const run = () => onRoute(parseHash(location.hash));
  window.addEventListener('hashchange', run);
  run();
  return () => window.removeEventListener('hashchange', run);
}
