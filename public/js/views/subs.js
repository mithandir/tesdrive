import { h } from '../dom.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { pickProvider } from '../provider.js';

export async function render(root, _route, ctx) {
  root.append(h('h1', { class: 'view-title' }, 'Subscriptions'));
  const provider = await pickProvider(ctx.api);
  return mountPagedGrid(root, {
    load: (token) => ctx.api.subscriptions(provider, token),
    provider, ctx, kind: 'tiles', emptyText: 'No subscriptions.',
  });
}
