import { h } from '../dom.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { tabLabels } from '../provider.js';

export async function render(root, route, ctx) {
  const provider = route.params.provider;
  root.append(h('h1', { class: 'view-title' }, tabLabels(provider)[1]));
  return mountPagedGrid(root, {
    load: (token) => ctx.api.subscriptions(provider, token),
    provider, ctx, kind: 'tiles', emptyText: provider === 'jellyfin' ? 'No libraries.' : 'No subscriptions.',
  });
}
