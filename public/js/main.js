import { api } from './api.js';
import { storage } from './storage.js';
import { startRouter, navigate } from './router.js';
import { h, clear } from './dom.js';
import { createTopbar } from './components/topbar.js';
import { createBanner } from './components/banner.js';

const app = document.getElementById('app');

const VIEWS = {
  feed: () => import('./views/feed.js'),
  subs: () => import('./views/subs.js'),
  channel: () => import('./views/channel.js'),
  search: () => import('./views/search.js'),
  history: () => import('./views/history.js'),
  settings: () => import('./views/settings.js'),
  watch: () => import('./views/watch.js'),
};

let stopRouter = null;
let cleanup = null;
let navToken = 0;
let routeCount = 0;

function teardown() {
  navToken++;
  stopRouter?.(); stopRouter = null;
  try { cleanup?.(); } catch { /* ignore */ }
  cleanup = null;
}

async function showPin() {
  teardown();
  clear(app);
  const { render } = await import('./views/pin.js');
  await render(app, { name: 'pin', params: {}, query: {} }, { api, storage, navigate, onAuthenticated: showApp });
}

function showApp() {
  teardown();
  routeCount = 0;
  clear(app);
  const topbar = createTopbar({ navigate });
  const bannerSlot = h('div');
  const viewRoot = h('div', { class: 'view' });
  const content = h('main', { class: 'content', id: 'content' }, bannerSlot, viewRoot);
  app.append(h('div', { class: 'shell' }, topbar.el, content));
  const banner = createBanner(bannerSlot);
  const ctx = {
    api, storage, navigate,
    showBanner: banner.show,
    onLoggedOut: showPin,
    // Back within the app; falls back to the feed when the page was opened directly on a deep link.
    back: () => { if (routeCount > 1) history.back(); else navigate('/feed'); },
  };

  stopRouter = startRouter(async (route) => {
    const token = ++navToken;
    routeCount++;
    try { cleanup?.(); } catch { /* ignore */ }
    cleanup = null;
    banner.clear();
    clear(viewRoot);
    const watching = route.name === 'watch';
    topbar.el.hidden = watching;
    content.classList.toggle('watching', watching);
    content.scrollTop = 0;
    topbar.setActive(route.name);
    try {
      const mod = await VIEWS[route.name]();
      if (token !== navToken) return;
      const dispose = await mod.render(viewRoot, route, ctx);
      if (token !== navToken) { dispose?.(); return; }
      cleanup = dispose ?? null;
    } catch (err) {
      if (token !== navToken) return;
      if (err?.code === 'unauthorized') return; // handled by onUnauthorized
      console.error(err);
      viewRoot.append(h('div', { class: 'error-state' }, h('strong', null, 'Something went wrong'), h('div', null, err?.message ?? String(err))));
    }
  });
}

api.onUnauthorized = () => { showPin(); };

(async function boot() {
  try {
    const { authenticated } = await api.authStatus();
    if (authenticated) showApp(); else await showPin();
  } catch {
    await showPin();
  }
})();
