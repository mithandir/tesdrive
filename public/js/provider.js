// Which provider the browse views talk to. Pure helpers so they can be unit-tested in Node.

const NAMES = { youtube: 'YouTube', jellyfin: 'Jellyfin', fixture: 'Fixture' };
const TAB_LABELS = { jellyfin: ['Home', 'Libraries'] };
const FEED_TITLES = { jellyfin: 'Home', fixture: 'Feed' };

// settings.provider if that provider is connected; else YouTube when connected, else the first
// connected one (e.g. the fixture provider in dev), else YouTube so the "connect" banner shows.
export function currentProvider(list = [], preferred = null) {
  if (preferred && list.find((p) => p.id === preferred)?.connected) return preferred;
  if (list.find((p) => p.id === 'youtube')?.connected) return 'youtube';
  return list.find((p) => p.connected)?.id ?? 'youtube';
}

// Providers shown in the top bar's switch: every connected one, plus the current one.
export function switchProviders(list = [], current = null) {
  return list.filter((p) => p.connected || p.id === current);
}

export function providerName(list = [], id) {
  return list.find((p) => p.id === id)?.name ?? NAMES[id] ?? id;
}

// [first tab, second tab] labels for the provider's browse routes.
export function tabLabels(id) {
  return TAB_LABELS[id] ?? ['Feed', 'Subscriptions'];
}

export function feedTitle(id) {
  return FEED_TITLES[id] ?? 'Latest from your subscriptions';
}

export async function pickProvider(api, preferred = null) {
  let list = [];
  try { list = await api.providers(); } catch { /* fall through */ }
  return currentProvider(list, preferred);
}
