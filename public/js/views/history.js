import { h, clear } from '../dom.js';
import { renderCards, selectHandler } from '../components/card-grid.js';

export async function render(root, _route, ctx) {
  const body = h('div');
  const clearBtn = h('button', {
    type: 'button', class: 'btn danger',
    onClick: () => { ctx.storage.clearHistory(); draw(); },
  }, 'Clear history');
  root.append(h('h1', { class: 'view-title' }, 'History', h('span', { class: 'spacer' }), clearBtn), body);

  function draw() {
    clear(body);
    const items = ctx.storage.getHistory();
    clearBtn.hidden = !items.length;
    if (!items.length) {
      body.append(h('div', { class: 'empty' }, 'Videos you watch will show up here.'));
      return;
    }
    renderCards(body, items, {
      onSelect: selectHandler(ctx.navigate),
      progressFor: (it) => (it.duration && it.lastPosition > 10 ? Math.min(1, it.lastPosition / it.duration) : 0),
    });
  }
  draw();
  return () => {};
}
