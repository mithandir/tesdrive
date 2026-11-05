import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentToSkip, DEFAULT_SKIP_CATEGORIES } from '../../public/js/player/segments.js';
import { createStorage } from '../../public/js/storage.js';

const segs = [{ start: 0, end: 5, category: 'intro' }, { start: 30, end: 60, category: 'sponsor' }];

test('segmentToSkip finds the enabled segment under the playhead', () => {
  const none = new Set();
  assert.equal(segmentToSkip(segs, 31, ['sponsor'], none), segs[1]);
  assert.equal(segmentToSkip(segs, 30, ['sponsor'], none), segs[1]);
  assert.equal(segmentToSkip(segs, 29.9, ['sponsor'], none), null);
  assert.equal(segmentToSkip(segs, 59.6, ['sponsor'], none), null, 'last half second is not worth a seek');
  assert.equal(segmentToSkip(segs, 2, ['sponsor'], none), null, 'intro disabled');
  assert.equal(segmentToSkip(segs, 2, ['sponsor', 'intro'], none), segs[0]);
});

test('segmentToSkip skips each segment only once', () => {
  assert.equal(segmentToSkip(segs, 40, ['sponsor'], new Set([segs[1]])), null);
});

test('storage defaults skip sponsor, self-promotion and reminders', () => {
  const mem = new Map();
  const s = createStorage({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) });
  assert.deepEqual(s.getSettings().skipCategories, DEFAULT_SKIP_CATEGORIES);
  s.saveSettings({ skipCategories: [] });
  assert.deepEqual(s.getSettings().skipCategories, []);
});
