import { api } from './api.js';
import { storage } from './storage.js';
import { startRouter, navigate, browsePath } from './router.js';
import { currentProvider, providerName } from './provider.js';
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

// Browse routes that must carry a provider in the URL (see router.js).
const SCOPED = new Set(['feed', 'subs', 'channel', 'search']);

let providerList = [];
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
  const topbar = createTopbar({ navigate, storage });
  const bannerSlot = h('div');
  const viewRoot = h('div', { class: 'view' });
  const content = h('main', { class: 'content', id: 'content' }, bannerSlot, viewRoot);
  app.append(h('div', { class: 'shell' }, topbar.el, content));
  const banner = createBanner(bannerSlot);
  const ctx = {
    api, storage, navigate,
    showBanner: banner.show,
    onLoggedOut: showPin,
    providerName: (id) => providerName(providerList, id),
    // Back within the app; falls back to the feed when the page was opened directly on a deep link.
    back: () => {
      if (routeCount > 1) history.back();
      else navigate(browsePath(currentProvider(providerList, storage.getSettings().provider), 'feed'));
    },
  };

  stopRouter = startRouter(async (route) => {
    const token = ++navToken;
    try { cleanup?.(); } catch { /* ignore */ }
    cleanup = null;
    banner.clear();
    clear(viewRoot);
    const watching = route.name === 'watch';
    if (!watching) {
      try { providerList = await api.providers(); } catch { /* keep the last known list */ }
      if (token !== navToken) return;
    }
    const current = currentProvider(providerList, storage.getSettings().provider);
    if (SCOPED.has(route.name) && !route.params.provider) {
      // Legacy unscoped URL (#/feed): send it to the current provider.
      location.replace(`#${browsePath(current, route.name, { id: route.params.id, q: route.query.q })}`);
      return;
    }
    routeCount++;
    if (!watching) topbar.setProviders(providerList, route.params.provider ?? current);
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
