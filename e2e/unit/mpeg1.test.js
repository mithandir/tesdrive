import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mpeg1Engine } from '../../public/js/player/engine-mpeg1.js';
import { AudioClock } from '../../public/js/player/audio-clock.js';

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
  const engine = new Mpeg1Engine({ canvas: {}, clock: new AudioClock(audio) });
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

test('MPEG1 restart-mode audio is re-opened at t before video and played on the first frame', async () => {
  const saved = { JSMpeg: globalThis.JSMpeg, location: globalThis.location, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  const players = [];
  globalThis.location = { protocol: 'http:', host: 'localhost' };
  globalThis.setInterval = () => 1;
  globalThis.clearInterval = () => {};
  globalThis.JSMpeg = { Player: class {
    constructor(_url, options) { this.options = options; this.currentTime = 0; this.source = { socket: { addEventListener() {} } }; players.push(this); }
    destroy() {}
  } };
  const audio = { currentTime: 0, paused: true, playbackRate: 1, _src: '', plays: 0,
    get src() { return this._src; },
    set src(v) { this._src = v; this.currentTime = 0; this.paused = true; },
    pause() { this.paused = true; }, play() { this.paused = false; this.plays++; return Promise.resolve(); },
    removeAttribute() {}, load() {} };
  const engine = new Mpeg1Engine({ canvas: {}, clock: new AudioClock(audio) });
  try {
    await engine.load({ audioUrl: '/a?track=2', audioSeek: 'restart', provider: 'fixture', id: 'multi', quality: 360, duration: 12 }, { startAt: 4 });
    assert.equal(audio.src, '/a?track=2&start=4');
    await engine.seek(8); // paused: only the audio source moves
    assert.equal(audio.src, '/a?track=2&start=8');
    assert.equal(engine.currentTime, 8);
    await engine.play();
    assert.equal(players.length, 1);
    assert.match(audio.src, /start=8(\.\d+)?$/);
    assert.equal(audio.paused, true, 'audio waits for the first decoded frame');
    players[0].options.onVideoDecode();
    assert.equal(audio.paused, false);
    await engine.seek(2);
    assert.equal(players.length, 2);
    assert.equal(audio.src, '/a?track=2&start=2');
    assert.equal(audio.paused, true);
    players[1].options.onVideoDecode();
    assert.equal(audio.paused, false);
  } finally {
    engine.destroy();
    Object.assign(globalThis, saved);
  }
});
