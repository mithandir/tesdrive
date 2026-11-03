import { detectEngine } from './detect.js';
import { WebCodecsEngine } from './engine-webcodecs.js';
import { Mpeg1Engine } from './engine-mpeg1.js';
import { AudioClock } from './audio-clock.js';

// Owns the <canvas> + <audio> pair (never a <video>) and the active engine.
// Events: 'state' (detail: loading|playing|paused|buffering|ended|error), 'error' (detail: message), 'engine' (detail: name).
export class Player extends EventTarget {
  #container; #storage; #audio; #clock; #canvas = null; #engine = null; #info = null; #engineName = null; #opening = 0;

  constructor(container, { storage }) {
    super();
    this.#container = container;
    this.#storage = storage;
    this.#audio = document.createElement('audio');
    this.#audio.preload = 'auto';
    this.#audio.setAttribute('playsinline', '');
    this.#audio.hidden = true;
    this.#clock = new AudioClock(this.#audio);
    container.append(this.#audio);
  }

  get engine() { return this.#engine; }
  get engineName() { return this.#engineName; }
  get info() { return this.#info; }
  get audio() { return this.#audio; }
  get currentTime() { return this.#engine?.currentTime ?? 0; }
  get duration() { return this.#engine?.duration ?? this.#info?.duration ?? 0; }
  get paused() { return this.#engine?.paused ?? true; }
  get supportsSpeed() { return this.#engineName === 'webcodecs'; }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // A canvas can only ever hold one context type (2d vs webgl), so every engine gets a fresh one.
  #freshCanvas() {
    this.#canvas?.remove();
    const c = document.createElement('canvas');
    c.className = 'player-canvas';
    c.width = 16;
    c.height = 9;
    this.#container.prepend(c);
    this.#canvas = c;
    return c;
  }

  #teardownEngine() {
    if (!this.#engine) return;
    this.#engine.destroy();
    this.#engine = null;
  }

  async open(info, { startAt = 0, engine: forced } = {}) {
    const ticket = ++this.#opening;
    this.#info = info;
    this.#teardownEngine();
    const settings = this.#storage.getSettings();
    let name = forced ?? await detectEngine(settings.engine, info);
    if (ticket !== this.#opening) return;
    for (;;) {
      try {
        await this.#start(name, info, startAt, ticket);
        return;
      } catch (err) {
        if (ticket !== this.#opening) return;
        this.#teardownEngine();
        // Auto mode: WebCodecs failing to load (codec/demux problem) falls back to MPEG1.
        if (!forced && settings.engine === 'auto' && name === 'webcodecs') { name = 'mpeg1'; continue; }
        this.#emit('state', 'error');
        this.#emit('error', String(err?.message ?? err));
        return;
      }
    }
  }

  async #start(name, info, startAt, ticket) {
    const canvas = this.#freshCanvas();
    const Engine = name === 'webcodecs' ? WebCodecsEngine : Mpeg1Engine;
    const engine = new Engine({ canvas, clock: this.#clock });
    engine.addEventListener('state', (e) => { if (this.#engine === engine) this.#emit('state', e.detail); });
    engine.addEventListener('error', (e) => {
      if (this.#engine !== engine) return;
      this.#emit('state', 'error');
      this.#emit('error', e.detail);
    });
    this.#engine = engine;
    this.#engineName = name;
    this.#emit('engine', name);
    const { volume, speed } = this.#storage.getSettings();
    this.#audio.volume = volume;
    await engine.load(info, { startAt });
    if (ticket !== this.#opening) { engine.destroy(); return; }
    this.setSpeed(speed);
  }

  async play() { await this.#engine?.play(); }
  pause() { this.#engine?.pause(); }
  async seek(sec) { await this.#engine?.seek(sec); }

  setVolume(v) {
    this.#audio.volume = Math.max(0, Math.min(1, v));
    this.#storage.saveSettings({ volume: this.#audio.volume });
  }

  setSpeed(rate) {
    const ok = this.#engine?.setPlaybackRate(rate) ?? false;
    if (ok) this.#storage.saveSettings({ speed: rate });
    return ok;
  }

  // Reopen (same or other engine) at the current position.
  async reopen({ engine } = {}) {
    if (!this.#info) return;
    await this.open(this.#info, { startAt: this.currentTime, engine });
  }

  async switchEngine(name = this.#engineName === 'webcodecs' ? 'mpeg1' : 'webcodecs') {
    await this.reopen({ engine: name });
  }

  destroy() {
    this.#opening++;
    this.#teardownEngine();
    this.#canvas?.remove();
    this.#audio.remove();
  }
}

export function createPlayer(container, opts) { return new Player(container, opts); }
