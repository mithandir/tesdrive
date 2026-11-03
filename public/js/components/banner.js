import { h, clear } from '../dom.js';

export function createBanner(slot) {
  return {
    show(message, { actionLabel, href } = {}) {
      clear(slot);
      slot.append(h('div', { class: 'banner', role: 'alert' },
        h('div', { class: 'banner-text' }, message),
        actionLabel && href ? h('a', { class: 'btn primary', href }, actionLabel) : null));
    },
    clear() { clear(slot); },
  };
}

export function notConnected(ctx) {
  ctx.showBanner('YouTube is not connected', { actionLabel: 'Connect', href: '#/settings' });
}
