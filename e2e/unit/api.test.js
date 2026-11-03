import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../../public/js/api.js';

test('stop progress survives page exit using keepalive without changing the body', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, ...init }); return { ok: true, status: 204 }; };
  try {
    for (const event of ['start', 'progress', 'pause', 'stop']) {
      const body = { id: 'movie', position: 5, event };
      await api.progress('jellyfin', body);
      const call = calls.at(-1);
      assert.equal(call.keepalive, event === 'stop');
      assert.equal(call.url, '/api/p/jellyfin/progress');
      assert.equal(call.credentials, 'same-origin');
      assert.deepEqual(JSON.parse(call.body), body);
    }
  } finally { globalThis.fetch = original; }
});
