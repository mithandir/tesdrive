// WebCodecs engine: mediabunny demuxes + decodes the proxied MP4 and frames are drawn to a
// 2D canvas. The <audio> element is the master clock. Never creates a <video> element.

export function syncDecision({ frameTs, audioTs }) {
  const d = frameTs - audioTs;
  if (d < -0.5 || d > 1) return 'restart';
  if (d < -0.05) return 'skip';
  if (d > 0.04) return 'wait';
  return 'draw';
}

export class WebCodecsEngine extends EventTarget {
  #canvas; #ctx; #audio; #info; #mb; #input; #sink; #iter = null; #pending = null;
  #gen = 0; #raf = 0; #pulling = false; #destroyed = false;

  constructor({ canvas, audio }) {
    super();
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    this.#audio = audio;
  }

  get currentTime() { return this.#audio.currentTime; }
  get duration() { return this.#info?.duration ?? this.#audio.duration ?? 0; }
  get paused() { return this.#audio.paused; }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async load(info, { startAt = 0 } = {}) {
    this.#info = info;
    this.#emit('state', 'loading');
    this.#mb ??= await import('/vendor/mediabunny.mjs');
    if (this.#destroyed) return;
    const { Input, UrlSource, ALL_FORMATS, CanvasSink } = this.#mb;
    this.#input = new Input({ source: new UrlSource(info.videoUrl), formats: ALL_FORMATS });
    const track = await this.#input.getPrimaryVideoTrack();
    if (!track) throw new Error('No video track');
    if (this.#destroyed) return;
    this.#canvas.width = track.displayWidth;
    this.#canvas.height = track.displayHeight;
    this.#sink = new CanvasSink(track, { poolSize: 2, fit: 'contain' });
    this.#bindAudio();
    this.#audio.src = info.audioUrl;
    this.#audio.currentTime = startAt;
    await this.#restartIterator(startAt);
    if (this.#destroyed) return;
    this.#loop();
    this.#emit('state', 'paused');
  }

  #bindAudio() {
    const a = this.#audio;
    a.onwaiting = () => this.#emit('state', 'buffering');
    a.onplaying = () => this.#emit('state', 'playing');
    a.onpause = () => { if (!a.ended) this.#emit('state', 'paused'); };
    a.onended = () => this.#emit('state', 'ended');
    a.onerror = () => this.#emit('error', 'Audio failed to load');
  }

  async #restartIterator(t) {
    const gen = ++this.#gen;
    const old = this.#iter;
    this.#iter = null;
    this.#pending = null;
    await old?.return?.();
    if (gen !== this.#gen) return;
    const iter = this.#sink.canvases(Math.max(0, t));
    this.#iter = iter;
    const first = await iter.next();
    if (gen !== this.#gen) return;
    if (first.done) return;
    // Hold the first frame as pending so the sync logic decides when to show it.
    this.#draw(first.value);
  }

  #draw(frame) {
    this.#ctx.drawImage(frame.canvas, 0, 0, this.#canvas.width, this.#canvas.height);
  }

  #loop = () => {
    this.#raf = requestAnimationFrame(this.#loop);
    if (this.#pulling || !this.#iter) return;
    this.#pulling = true;
    this.#tick()
      .catch((e) => { if (!this.#destroyed) this.#emit('error', String(e?.message ?? e)); })
      .finally(() => { this.#pulling = false; });
  };

  async #tick() {
    const gen = this.#gen;
    for (let i = 0; i < 8; i++) { // bounded catch-up per animation frame
      if (!this.#pending) {
        const r = await this.#iter.next();
        if (gen !== this.#gen || r.done) return;
        this.#pending = r.value;
      }
      const decision = syncDecision({ frameTs: this.#pending.timestamp, audioTs: this.#audio.currentTime });
      if (decision === 'wait') return;
      if (decision === 'restart') { await this.#restartIterator(this.#audio.currentTime); return; }
      if (decision === 'draw') { this.#draw(this.#pending); this.#pending = null; return; }
      this.#pending = null; // 'skip'
    }
  }

  async play() { await this.#audio.play(); }
  pause() { this.#audio.pause(); }

  async seek(sec) {
    const t = Math.max(0, Math.min(sec, this.duration || sec));
    this.#audio.currentTime = t;
    await this.#restartIterator(t);
  }

  setPlaybackRate(rate) { this.#audio.playbackRate = rate; return true; }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    cancelAnimationFrame(this.#raf);
    this.#gen++;
    this.#iter?.return?.().catch?.(() => {});
    this.#iter = null;
    try { this.#input?.dispose?.(); } catch { /* already disposed */ }
    const a = this.#audio;
    a.onwaiting = a.onplaying = a.onpause = a.onended = a.onerror = null;
    a.pause();
    a.removeAttribute('src');
    a.load();
  }
}
