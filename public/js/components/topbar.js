import { h, clear } from '../dom.js';
import { icon } from './icons.js';
import { browsePath } from '../router.js';
import { switchProviders, tabLabels } from '../provider.js';

// Routes that belong under a tab for highlighting purposes.
const TAB_OF = { channel: 'subs' };

export function createTopbar({ navigate, storage }) {
  let current = 'youtube';
  let routeName = 'feed';
  const tabEls = new Map();
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Sections' });
  const switchEl = h('div', { class: 'provider-switch', role: 'group', 'aria-label': 'Provider', hidden: true });

  const tabDefs = () => {
    const [feed, subs] = tabLabels(current);
    return [
      ['feed', feed, browsePath(current, 'feed')],
      ['subs', subs, browsePath(current, 'subs')],
      ['search', 'Search', browsePath(current, 'search')],
      ['history', 'History', '/history'],
    ];
  };

  function drawTabs() {
    clear(tabs);
    tabEls.clear();
    for (const [name, label, path] of tabDefs()) {
      const el = h('button', { type: 'button', class: 'tab', onClick: () => navigate(path) }, label);
      tabEls.set(name, el);
      tabs.append(el);
    }
    highlight();
  }

  function drawSwitch(list) {
    clear(switchEl);
    const shown = switchProviders(list, current);
    switchEl.hidden = shown.length < 2;
    for (const p of shown) {
      switchEl.append(h('button', {
        type: 'button', class: 'seg', 'aria-pressed': p.id === current ? 'true' : 'false',
        onClick: () => {
          storage?.saveSettings({ provider: p.id });
          navigate(browsePath(p.id, 'feed'));
        },
      }, p.name));
    }
  }

  const settingsBtn = h('button', {
    type: 'button', class: 'icon-btn', 'aria-label': 'Settings', onClick: () => navigate('/settings'), html: icon('settings'),
  });
  const actions = h('div', { class: 'actions' }, settingsBtn);
  if (document.documentElement.requestFullscreen) {
    actions.append(h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': 'Fullscreen', html: icon('fullscreen'),
      onClick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}),
    }));
  }

  const el = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, h('div', { class: 'brand-mark', html: icon('play', 24) }), h('span', null, 'tes-drive')),
    switchEl, tabs, actions);

  function highlight() {
    const active = TAB_OF[routeName] ?? routeName;
    for (const [name, tab] of tabEls) {
      if (name === active) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
    }
    if (routeName === 'settings') settingsBtn.setAttribute('aria-current', 'page'); else settingsBtn.removeAttribute('aria-current');
  }

  drawTabs();

  return {
    el,
    // `list` is the /api/providers result, `provider` the provider the tabs point at.
    setProviders(list, provider) {
      current = provider;
      drawSwitch(list);
      drawTabs();
    },
    setActive(name) {
      routeName = name;
      highlight();
    },
  };
}
