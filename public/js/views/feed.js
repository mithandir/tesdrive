import { h } from '../dom.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { pickProvider } from '../provider.js';

export async function render(root, _route, ctx) {
  root.append(h('h1', { class: 'view-title' }, 'Latest from your subscriptions'));
  const provider = await pickProvider(ctx.api);
  return mountPagedGrid(root, {
    load: (token) => ctx.api.feed(provider, token),
    provider, ctx, emptyText: 'No recent videos.',
    progressFor: (item) => progress(ctx, provider, item),
  });
}

export function progress(ctx, provider, item) {
  const pos = ctx.storage.getPosition(item.provider ?? provider, item.id);
  return pos > 10 && item.duration ? Math.min(1, pos / item.duration) : 0;
}
