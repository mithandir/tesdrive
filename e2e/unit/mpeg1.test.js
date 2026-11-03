import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mpeg1Engine } from '../../public/js/player/engine-mpeg1.js';

test('MPEG1 uses realtime audio, pauses during resync, and cancels pending play', async () => {
  const saved = { JSMpeg: globalThis.JSMpeg, location: globalThis.location, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  let instances = 0, drift;
  globalThis.location = { protocol: 'http:', host: 'localhost' };
  globalThis.setInterval = (fn) => { drift = fn; return 1; };
  globalThis.clearInterval = () => {};
  globalThis.JSMpeg = { Player: class {
    constructor(_url, options) { instances++; this.options = options; this.currentTime = 0; this.source = { socket: { addEventListener() {} } }; }
    destroy() {}
  } };
  const audio = { currentTime: 0, playbackRate: 2, paused: true,
    pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); },
    removeAttribute() {}, load() {} };
  const engine = new Mpeg1Engine({ canvas: {}, audio });
  try {
    await engine.load({ audioUrl: '/audio', provider: 'fixture', id: 'demo', quality: 360, duration: 30 });
    assert.equal(audio.playbackRate, 1);
    await engine.play();
    assert.equal(instances, 1);
    audio.paused = false; audio.currentTime = 5;
    drift();
    assert.equal(instances, 2);
    assert.equal(audio.paused, true, 'resync must wait for the first video frame');
    engine.pause();
    let resolve;
    audio.play = () => new Promise((r) => { resolve = r; });
    const pending = engine.play();
    engine.pause();
    resolve(); await pending;
    assert.equal(instances, 2, 'paused play request must not open a WebSocket');
  } finally {
    engine.destroy();
    Object.assign(globalThis, saved);
  }
});
