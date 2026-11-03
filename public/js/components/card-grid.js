import { h, clear } from '../dom.js';
import { icon } from './icons.js';
import { formatDuration, relativeTime } from '../format.js';
import { notConnected } from './banner.js';
import { browsePath } from '../router.js';

function card(item, { provider, onSelect, progressFor }) {
  const live = !!item.live;
  const folder = item.kind === 'folder';
  const p = item.provider ?? provider;
  const select = () => {
    if (live) return;
    if (folder) onSelect({ channel: item.id, provider: p });
    else onSelect({ ...item, provider: p });
  };
  const pct = item.progress > 0 ? item.progress : progressFor?.(item);
  const badge = live ? h('span', { class: 'badge live' }, 'LIVE')
    : folder ? h('span', { class: 'badge folder', html: `${icon('folder', 18)}<span>Folder</span>` })
      : (item.duration ? h('span', { class: 'badge' }, formatDuration(item.duration)) : null);
  const thumb = h('div', { class: 'thumb' },
    item.thumbnail ? h('img', { src: item.thumbnail, alt: '', loading: 'lazy', draggable: 'false' })
      : (folder ? h('div', { class: 'thumb-folder', html: icon('folder', 72) }) : null),
    badge,
    pct ? h('div', { class: 'card-progress' }, h('i', { style: `width:${Math.round(pct * 100)}%` })) : null);
  const meta = h('div', { class: 'card-meta' },
    item.channelTitle
      ? (item.channelId
        ? h('button', {
          type: 'button', class: 'channel-link',
          onClick: (e) => { e.stopPropagation(); onSelect({ channel: item.channelId, provider: p }); },
        }, item.channelTitle)
        : h('span', null, item.channelTitle))
      : null,
    item.publishedAt ? h('span', null, relativeTime(item.publishedAt)) : null);
  return h('div', {
    class: 'card', role: 'button', tabindex: '0', 'aria-disabled': live ? 'true' : null,
    'aria-label': item.title, onClick: select,
    onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } },
  }, thumb, h('div', { class: 'card-body' }, h('div', { class: 'card-title' }, item.title), meta));
}

function tile(channel, { provider, onSelect }) {
  const initial = (channel.title || '?').trim().charAt(0).toUpperCase();
  return h('button', { type: 'button', class: 'tile', onClick: () => onSelect({ channel: channel.id, provider }) },
    h('div', { class: 'avatar' }, channel.thumbnail ? h('img', { src: channel.thumbnail, alt: '', loading: 'lazy' }) : initial),
    h('div', { class: 'tile-name' }, channel.title));
}

// Appends cards (or channel tiles) into `container`, creating the grid element on first use.
export function renderCards(container, items, opts) {
  const kind = opts.kind ?? 'cards';
  let grid = container.querySelector(':scope > .grid, :scope > .tiles');
  if (!grid) {
    grid = h('div', { class: kind === 'tiles' ? 'tiles' : 'grid' });
    container.append(grid);
  }
  for (const item of items) grid.append(kind === 'tiles' ? tile(item, opts) : card(item, opts));
  return grid;
}

export function selectHandler(navigate) {
  return (sel) => {
    if (sel.channel) navigate(browsePath(sel.provider, 'channel', { id: sel.channel }));
    else navigate(`/watch/${encodeURIComponent(sel.provider)}/${encodeURIComponent(sel.id)}`);
  };
}

// Loads pages via `load(pageToken)` and renders them with a big "Load more" button.
// Returns a cleanup function.
export function mountPagedGrid(root, { load, provider, ctx, kind = 'cards', emptyText = 'Nothing here yet.', onItems, onPage, progressFor }) {
  let dead = false;
  let token;
  const list = h('div');
  const foot = h('div');
  root.append(list, foot);
  const opts = { provider, kind, onSelect: selectHandler(ctx.navigate), progressFor };

  async function loadPage(first) {
    clear(foot);
    foot.append(h('div', { class: 'loading-state' }, h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' })));
    let page;
    try {
      page = await load(token);
    } catch (err) {
      if (dead) return;
      clear(foot);
      if (err.code === 'not_connected') {
        notConnected(ctx, provider);
        foot.append(h('div', { class: 'empty' }, h('div', null, `Connect ${ctx.providerName(provider)} to see videos here.`),
          h('a', { class: 'btn primary big', href: '#/settings' }, 'Open settings')));
      } else {
        foot.append(h('div', { class: 'error-state' }, h('strong', null, 'Could not load'), h('div', null, err.message),
          h('button', { type: 'button', class: 'btn primary', onClick: () => loadPage(first), html: `${icon('refresh', 24)}<span>Retry</span>` })));
      }
      return;
    }
    if (dead) return;
    clear(foot);
    token = page.nextPageToken;
    onPage?.(page);
    if (page.items.length) {
      renderCards(list, page.items, opts);
      onItems?.(page.items);
    } else if (first) {
      foot.append(h('div', { class: 'empty' }, emptyText));
    }
    if (token) {
      foot.append(h('div', { class: 'load-more-wrap' },
        h('button', { type: 'button', class: 'btn big', onClick: () => loadPage(false) }, 'Load more')));
    }
  }
  loadPage(true);
  return () => { dead = true; };
}
