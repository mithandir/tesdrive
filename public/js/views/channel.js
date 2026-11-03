import { h } from '../dom.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { pickProvider } from '../provider.js';
import { progress } from './feed.js';

export async function render(root, route, ctx) {
  const title = h('h1', { class: 'view-title' }, 'Channel');
  root.append(title);
  const provider = await pickProvider(ctx.api);
  return mountPagedGrid(root, {
    load: (token) => ctx.api.channel(provider, route.params.id, token),
    provider, ctx, emptyText: 'No videos on this channel.',
    onItems: (items) => { if (items[0]?.channelTitle) title.textContent = items[0].channelTitle; },
    progressFor: (item) => progress(ctx, provider, item),
  });
}
