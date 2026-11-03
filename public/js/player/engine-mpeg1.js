// MPEG1 fallback engine: server ffmpeg -> MPEG-TS over WebSocket -> JSMpeg (WebGL) -> canvas.
// Video-only stream; the AudioClock (<audio> element) plays the audio track and is the master clock.
/* global JSMpeg */

export function buildWsUrl(loc, info, start) {
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const q = Math.min(info.quality, 480);
  const s = Math.round(start * 100) / 100;
  return `${proto}//${loc.host}/ws/mpeg1?provider=${encodeURIComponent(info.provider)}&id=${encodeURIComponent(info.id)}&q=${q}&start=${s}`;
}

export function needsResync({ startedAt, videoTime, audioTime }) {
  return Math.abs(startedAt + videoTime - audioTime) > 1.5;
}

export class Mpeg1Engine extends EventTarget {
  #canvas; #clock; #info; #player = null; #startedAt = 0; #driftTimer = 0; #reconnects = 0; #wantPlay = false; #playRequest = 0;

  constructor({ canvas, clock }) {
    super();
    this.#canvas = canvas;
    this.#clock = clock;
  }

  get currentTime() { return this.#clock.time; }
  get duration() { return this.#info?.duration ?? 0; }
  get paused() { return !this.#wantPlay; }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async load(info, { startAt = 0 } = {}) {
    this.#info = info;
    const a = this.#clock.audio;
    this.#clock.playbackRate = 1;
    this.#clock.load(info, startAt);
    a.onended = () => { this.#wantPlay = false; this.#stopVideo(); this.#emit('state', 'ended'); };
    a.onerror = () => this.#emit('error', 'Audio failed to load');
    a.onwaiting = () => { if (this.#wantPlay) this.#emit('state', 'buffering'); };
    a.onplaying = () => this.#emit('state', 'playing');
    this.#emit('state', 'paused');
  }

  async play() {
    const request = ++this.#playRequest;
    this.#wantPlay = true;
    this.#reconnects = 0;
    this.#emit('state', 'loading');
    this.#clock.pause();
    // Prime audio inside the user gesture so the later play() (after the first video frame) is allowed.
    try { await this.#clock.play(); this.#clock.pause(); } catch { /* may be blocked; retried on first frame */ }
    if (!this.#wantPlay || request !== this.#playRequest) return;
    this.#startVideo(this.#clock.time);
  }

  #startVideo(t) {
    this.#clock.pause();
    // Position (and for restart-mode audio, re-open) the audio at t now so it is buffered when the first frame lands.
    this.#clock.seek(t);
    this.#stopVideo();
    this.#startedAt = t;
    let first = true;
    const url = buildWsUrl(location, this.#info, t);
    this.#player = new JSMpeg.Player(url, {
      canvas: this.#canvas, audio: false, streaming: true, pauseWhenHidden: false,
      videoBufferSize: 1024 * 1024, preserveDrawingBuffer: true,
      reconnectInterval: 0, // we handle reconnects ourselves (see #onSocketClose)
      onVideoDecode: () => {
        if (!first) return;
        first = false;
        this.#reconnects = 0;
        this.#clock.play().catch((e) => this.#emit('error', String(e?.message ?? e)));
      },
    });
    this.#watchSocket(this.#player);
    clearInterval(this.#driftTimer);
    this.#driftTimer = setInterval(() => {
      if (!this.#player || this.#clock.paused) return;
      if (needsResync({ startedAt: this.#startedAt, videoTime: this.#player.currentTime ?? 0, audioTime: this.#clock.time })) {
        this.#startVideo(this.#clock.time);
      }
    }, 5000);
  }

  // JSMpeg opens its WebSocket asynchronously (after WASM init), so wait for it to exist.
  #watchSocket(player, tries = 0) {
    if (this.#player !== player) return;
    const ws = player.source?.socket;
    if (ws) {
      ws.addEventListener('close', (ev) => { if (this.#player === player) this.#onSocketClose(ev); });
    } else if (tries < 100) {
      setTimeout(() => this.#watchSocket(player, tries + 1), 50);
    }
  }

  #onSocketClose(ev) {
    if (!this.#wantPlay || ev.code === 1000) return;
    if (ev.code === 4429) { this.#fail('Server busy: another transcode is running'); return; }
    if (this.#reconnects++ < 1) { this.#startVideo(this.#clock.time); return; }
    this.#fail(ev.reason || 'Video stream disconnected');
  }

  #fail(message) {
    this.#wantPlay = false;
    this.#stopVideo();
    this.#clock.pause();
    this.#emit('error', message);
  }

  #stopVideo() {
    clearInterval(this.#driftTimer);
    const p = this.#player;
    this.#player = null; // cleared first so the close handler of the dying socket is ignored
    try { p?.destroy(); } catch { /* ignore */ }
  }

  pause() {
    this.#playRequest++;
    this.#wantPlay = false;
    this.#stopVideo();
    this.#clock.pause();
    this.#emit('state', 'paused');
  }

  async seek(sec) {
    const t = Math.max(0, Math.min(sec, this.duration || sec));
    if (this.#wantPlay) {
      this.#emit('state', 'loading');
      this.#startVideo(t);
    } else {
      this.#clock.seek(t);
    }
  }

  setPlaybackRate() { return false; }

  destroy() {
    this.#playRequest++;
    this.#wantPlay = false;
    this.#stopVideo();
    const a = this.#clock.audio;
    a.onended = a.onerror = a.onwaiting = a.onplaying = null;
    this.#clock.reset();
  }
}
