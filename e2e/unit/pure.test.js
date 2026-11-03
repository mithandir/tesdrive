import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, relativeTime } from '../../public/js/format.js';
import { parseHash, browsePath } from '../../public/js/router.js';
import { createStorage } from '../../public/js/storage.js';

test('formatDuration', () => {
  assert.equal(formatDuration(5), '0:05');
  assert.equal(formatDuration(212), '3:32');
  assert.equal(formatDuration(3723), '1:02:03');
});
test('relativeTime', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  assert.equal(relativeTime('2026-11-03T11:00:00Z', now), '1 hour ago');
  assert.equal(relativeTime('2026-10-31T12:00:00Z', now), '3 days ago');
});
test('parseHash', () => {
  assert.deepEqual(parseHash('#/watch/youtube/abc123def45'), { name: 'watch', params: { provider: 'youtube', id: 'abc123def45' }, query: {} });
  assert.deepEqual(parseHash('#/search?q=cats'), { name: 'search', params: {}, query: { q: 'cats' } });
  assert.deepEqual(parseHash('#/channel/UCx'), { name: 'channel', params: { id: 'UCx' }, query: {} });
  assert.deepEqual(parseHash(''), { name: 'feed', params: {}, query: {} });
  assert.deepEqual(parseHash('#/settings?yt=connected'), { name: 'settings', params: {}, query: { yt: 'connected' } });
});
test('parseHash scoped browse routes', () => {
  assert.deepEqual(parseHash('#/jellyfin/feed'), { name: 'feed', params: { provider: 'jellyfin' }, query: {} });
  assert.deepEqual(parseHash('#/youtube/subs'), { name: 'subs', params: { provider: 'youtube' }, query: {} });
  assert.deepEqual(parseHash('#/jellyfin/channel/a%2Fb'), { name: 'channel', params: { provider: 'jellyfin', id: 'a/b' }, query: {} });
  assert.deepEqual(parseHash('#/fixture/search?q=cats'), { name: 'search', params: { provider: 'fixture' }, query: { q: 'cats' } });
  assert.deepEqual(parseHash('#/jellyfin/channel'), { name: 'feed', params: {}, query: {} });
  assert.deepEqual(parseHash('#/jellyfin'), { name: 'feed', params: {}, query: {} });
  assert.deepEqual(parseHash('#/jellyfin/bogus'), { name: 'feed', params: {}, query: {} });
  // unscoped legacy routes carry no provider (main.js redirects them)
  assert.deepEqual(parseHash('#/subs'), { name: 'subs', params: {}, query: {} });
  // watch/history/settings are never provider-scoped
  assert.deepEqual(parseHash('#/watch/jellyfin/abc'), { name: 'watch', params: { provider: 'jellyfin', id: 'abc' }, query: {} });
  assert.deepEqual(parseHash('#/history'), { name: 'history', params: {}, query: {} });
});
test('browsePath', () => {
  assert.equal(browsePath('jellyfin', 'feed'), '/jellyfin/feed');
  assert.equal(browsePath('youtube', 'channel', { id: 'UC x' }), '/youtube/channel/UC%20x');
  assert.equal(browsePath('youtube', 'search', { q: 'a b' }), '/youtube/search?q=a%20b');
  assert.equal(browsePath('youtube', 'search'), '/youtube/search');
});
test('storage history and settings', () => {
  const mem = new Map();
  const s = createStorage({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) });
  assert.equal(s.getSettings().engine, 'auto');
  assert.equal(s.getSettings().quality, 720);
  assert.equal(s.getSettings().provider, null);
  assert.equal(s.getSettings().subtitleLang, null);
  s.saveSettings({ engine: 'mpeg1' });
  assert.equal(s.getSettings().engine, 'mpeg1');
  s.recordHistory({ provider: 'youtube', id: 'a', title: 'A' }, 42);
  s.recordHistory({ provider: 'youtube', id: 'b', title: 'B' }, 1);
  s.recordHistory({ provider: 'youtube', id: 'a', title: 'A' }, 50);
  assert.deepEqual(s.getHistory().map((h) => h.id), ['a', 'b']);
  assert.equal(s.getPosition('youtube', 'a'), 50);
  for (let i = 0; i < 120; i++) s.recordHistory({ provider: 'p', id: String(i), title: 't' }, 0);
  assert.equal(s.getHistory().length, 100);
});

import { chooseEngine, detectEngine } from '../../public/js/player/detect.js';
import { syncDecision } from '../../public/js/player/engine-webcodecs.js';
test('chooseEngine', () => {
  assert.equal(chooseEngine({ setting: 'auto', webcodecsSupported: true }), 'webcodecs');
  assert.equal(chooseEngine({ setting: 'auto', webcodecsSupported: false }), 'mpeg1');
  assert.equal(chooseEngine({ setting: 'mpeg1', webcodecsSupported: true }), 'mpeg1');
  assert.equal(chooseEngine({ setting: 'webcodecs', webcodecsSupported: false }), 'webcodecs');
});
test('chooseEngine honours engineHint only in auto', () => {
  assert.equal(chooseEngine({ setting: 'auto', webcodecsSupported: true, engineHint: 'mpeg1' }), 'mpeg1');
  assert.equal(chooseEngine({ setting: 'auto', webcodecsSupported: false, engineHint: 'mpeg1' }), 'mpeg1');
  assert.equal(chooseEngine({ setting: 'webcodecs', webcodecsSupported: true, engineHint: 'mpeg1' }), 'webcodecs');
  assert.equal(chooseEngine({ setting: 'auto', webcodecsSupported: true, engineHint: undefined }), 'webcodecs');
});
test('detectEngine skips the capability check for engineHint', async () => {
  assert.equal(await detectEngine('auto', { engineHint: 'mpeg1', videoCodec: 'avc1.4d401f' }), 'mpeg1');
  assert.equal(await detectEngine('mpeg1', {}), 'mpeg1');
  assert.equal(await detectEngine('auto', { videoCodec: 'avc1.4d401f' }), 'mpeg1'); // no VideoDecoder in Node
});
test('syncDecision', () => {
  assert.equal(syncDecision({ frameTs: 10.0, audioTs: 10.02 }), 'draw');
  assert.equal(syncDecision({ frameTs: 9.0, audioTs: 10.0 }), 'restart');  // lagging > 0.5
  assert.equal(syncDecision({ frameTs: 9.8, audioTs: 10.0 }), 'skip');     // behind but < 0.5: drop frame, pull next
  assert.equal(syncDecision({ frameTs: 10.3, audioTs: 10.0 }), 'wait');    // ahead: hold frame
  assert.equal(syncDecision({ frameTs: 11.5, audioTs: 10.0 }), 'restart'); // ahead > 1
});

import { buildWsUrl, needsResync } from '../../public/js/player/engine-mpeg1.js';
test('buildWsUrl', () => {
  assert.equal(buildWsUrl({ protocol: 'https:', host: 't.example.com' }, { provider: 'youtube', id: 'abc', quality: 720 }, 12.345),
    'wss://t.example.com/ws/mpeg1?provider=youtube&id=abc&q=480&start=12.35');
  assert.equal(buildWsUrl({ protocol: 'http:', host: 'localhost:8080' }, { provider: 'fixture', id: 'demo', quality: 360 }, 0),
    'ws://localhost:8080/ws/mpeg1?provider=fixture&id=demo&q=360&start=0');
});
test('needsResync', () => {
  assert.equal(needsResync({ startedAt: 10, videoTime: 2, audioTime: 12.4 }), false);
  assert.equal(needsResync({ startedAt: 10, videoTime: 2, audioTime: 14 }), true);
});

import { currentProvider, switchProviders, providerName, tabLabels } from '../../public/js/provider.js';
test('currentProvider', () => {
  const yt = (connected) => ({ id: 'youtube', name: 'YouTube', connected });
  const jf = (connected) => ({ id: 'jellyfin', name: 'Jellyfin', connected });
  const fx = { id: 'fixture', name: 'Fixture', connected: true };
  assert.equal(currentProvider([yt(true), jf(true)], 'jellyfin'), 'jellyfin');
  assert.equal(currentProvider([yt(true), jf(false)], 'jellyfin'), 'youtube'); // preferred but not connected
  assert.equal(currentProvider([yt(true), jf(true)], null), 'youtube');
  assert.equal(currentProvider([yt(false), jf(true)], null), 'jellyfin');
  assert.equal(currentProvider([yt(false), fx, jf(false)], null), 'fixture');
  assert.equal(currentProvider([yt(false), jf(false)], null), 'youtube');
  assert.equal(currentProvider([], null), 'youtube');
});
test('switchProviders / providerName / tabLabels', () => {
  const list = [{ id: 'youtube', name: 'YouTube', connected: false }, { id: 'fixture', name: 'Fixture', connected: true }, { id: 'jellyfin', name: 'Jellyfin', connected: false }];
  assert.deepEqual(switchProviders(list, 'fixture').map((p) => p.id), ['fixture']);
  assert.deepEqual(switchProviders(list, 'youtube').map((p) => p.id), ['youtube', 'fixture']);
  assert.equal(providerName(list, 'jellyfin'), 'Jellyfin');
  assert.equal(providerName([], 'jellyfin'), 'Jellyfin');
  assert.deepEqual(tabLabels('jellyfin'), ['Home', 'Libraries']);
  assert.deepEqual(tabLabels('youtube'), ['Feed', 'Subscriptions']);
  assert.deepEqual(tabLabels('fixture'), ['Feed', 'Subscriptions']);
});
