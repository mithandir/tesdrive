import { h } from '../dom.js';
import { icon } from './icons.js';

const TABS = [
  ['feed', 'Feed', '/feed'],
  ['subs', 'Subscriptions', '/subs'],
  ['search', 'Search', '/search'],
  ['history', 'History', '/history'],
];
// Routes that belong under a tab for highlighting purposes.
const TAB_OF = { channel: 'subs' };

export function createTopbar({ navigate }) {
  const tabEls = new Map();
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Sections' },
    TABS.map(([name, label, path]) => {
      const el = h('button', { type: 'button', class: 'tab', onClick: () => navigate(path) }, label);
      tabEls.set(name, el);
      return el;
    }));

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
    tabs, actions);

  return {
    el,
    setActive(routeName) {
      const active = TAB_OF[routeName] ?? routeName;
      for (const [name, tab] of tabEls) {
        if (name === active) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
      }
      if (routeName === 'settings') settingsBtn.setAttribute('aria-current', 'page'); else settingsBtn.removeAttribute('aria-current');
    },
  };
}
