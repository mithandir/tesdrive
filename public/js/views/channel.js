import { h } from '../dom.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { progress } from './feed.js';

export async function render(root, route, ctx) {
  const provider = route.params.provider;
  const title = h('h1', { class: 'view-title' }, 'Channel');
  root.append(title);
  let named = false;
  return mountPagedGrid(root, {
    load: (token) => ctx.api.channel(provider, route.params.id, token),
    provider, ctx, emptyText: provider === 'jellyfin' ? 'This folder is empty.' : 'No videos on this channel.',
    onPage: (page) => { if (page.title) { title.textContent = page.title; named = true; } },
    onItems: (items) => { if (!named && items[0]?.channelTitle) title.textContent = items[0].channelTitle; },
    progressFor: (item) => progress(ctx, provider, item),
  });
}
