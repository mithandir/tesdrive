// The <audio> element is the master clock for both engines. AudioClock hides how seeking works:
//  - 'range' (default): the audio URL supports HTTP range requests, so seeking sets currentTime.
//  - 'restart': the URL is a live transcode that cannot be ranged. Seeking reloads it with
//    &start=<sec>, and the new stream's t=0 equals that start in media time.

export function withStart(url, t) {
  const v = Math.round(t * 100) / 100;
  return `${url}${url.includes('?') ? '&' : '?'}start=${v}`;
}

export class AudioClock extends EventTarget {
  #audio; #url = null; #restart = false; #base = 0; #rate = 1;

  constructor(audio) {
    super();
    this.#audio = audio;
  }

  get audio() { return this.#audio; }

  load(info, startAt = 0) {
    this.#url = info.audioUrl;
    this.#restart = info.audioSeek === 'restart';
    if (this.#restart) {
      this.#base = startAt;
      this.#setSrc(withStart(this.#url, startAt));
    } else {
      this.#base = 0;
      this.#setSrc(this.#url);
      this.#audio.currentTime = startAt;
    }
  }

  get time() { return this.#restart ? this.#base + this.#audio.currentTime : this.#audio.currentTime; }

  seek(t) {
    if (!this.#restart) {
      this.#audio.currentTime = t;
      return;
    }
    const wasPlaying = !this.#audio.paused;
    this.#base = t;
    this.#setSrc(withStart(this.#url, t));
    if (wasPlaying) this.#audio.play().catch(() => {});
  }

  play() { return this.#audio.play(); }
  pause() { this.#audio.pause(); }
  get paused() { return this.#audio.paused; }
  get ended() { return this.#audio.ended; }

  get playbackRate() { return this.#rate; }
  set playbackRate(r) {
    this.#rate = r;
    this.#audio.defaultPlaybackRate = r;
    this.#audio.playbackRate = r;
  }

  reset() {
    this.#audio.pause();
    if (typeof this.#audio.removeAttribute === 'function') this.#audio.removeAttribute('src');
    else this.#audio.src = '';
    this.#audio.load();
    this.#url = null;
    this.#base = 0;
    this.#restart = false;
  }

  // Assigning src runs the media element load algorithm, which also resets the playback rate.
  #setSrc(src) {
    this.#audio.src = src;
    this.#audio.playbackRate = this.#rate;
  }
}
