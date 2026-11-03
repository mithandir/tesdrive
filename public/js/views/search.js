import { h } from '../dom.js';
import { icon } from '../components/icons.js';
import { mountPagedGrid } from '../components/card-grid.js';
import { pickProvider } from '../provider.js';
import { progress } from './feed.js';

export async function render(root, route, ctx) {
  const q = (route.query.q ?? '').trim();
  const input = h('input', {
    class: 'search-input', type: 'search', name: 'q', value: q, placeholder: 'Search videos',
    'aria-label': 'Search', autocomplete: 'off', enterkeyhint: 'search',
  });
  root.append(h('form', {
    class: 'search-form',
    onSubmit: (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) ctx.navigate(`/search?q=${encodeURIComponent(v)}`);
    },
  }, input, h('button', { type: 'submit', class: 'btn primary big', html: `${icon('search', 28)}<span>Search</span>` })));
  if (!q) {
    input.focus();
    return () => {};
  }
  const provider = await pickProvider(ctx.api);
  return mountPagedGrid(root, {
    load: (token) => ctx.api.search(provider, q, token),
    provider, ctx, emptyText: `No results for “${q}”.`,
    progressFor: (item) => progress(ctx, provider, item),
  });
}
