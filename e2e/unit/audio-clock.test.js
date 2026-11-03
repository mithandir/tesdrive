import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioClock, withStart } from '../../public/js/player/audio-clock.js';

// Minimal <audio> stand-in: assigning src resets the position and pauses, like the real load algorithm.
function fakeAudio() {
  const a = {
    currentTime: 0, paused: true, ended: false, playbackRate: 1, defaultPlaybackRate: 1, plays: 0, loads: 0,
    _src: '',
    get src() { return this._src; },
    set src(v) { this._src = v; this.currentTime = 0; this.paused = true; this.playbackRate = this.defaultPlaybackRate; },
    play() { this.paused = false; this.plays++; return Promise.resolve(); },
    pause() { this.paused = true; },
    load() { this.loads++; },
    removeAttribute(name) { if (name === 'src') this._src = ''; },
  };
  return a;
}

test('withStart appends start with ? or &', () => {
  assert.equal(withStart('/a/audio?track=2', 5), '/a/audio?track=2&start=5');
  assert.equal(withStart('/a/audio', 12.345), '/a/audio?start=12.35');
  assert.equal(withStart('/a/audio', 0), '/a/audio?start=0');
  assert.equal(withStart('/a/audio', 1.5), '/a/audio?start=1.5');
});

test('range mode: time is audio.currentTime and seek sets it', () => {
  const audio = fakeAudio();
  const clock = new AudioClock(audio);
  assert.equal(clock.audio, audio);
  clock.load({ audioUrl: '/a.m4a' }, 7);
  assert.equal(audio.src, '/a.m4a');
  assert.equal(audio.currentTime, 7);
  assert.equal(clock.time, 7);
  audio.currentTime = 9;
  assert.equal(clock.time, 9);
  const before = audio.src;
  clock.seek(30);
  assert.equal(audio.currentTime, 30);
  assert.equal(audio.src, before);
  assert.equal(clock.time, 30);
});

test('restart mode: base offset, seek reloads the stream with start=', async () => {
  const audio = fakeAudio();
  const clock = new AudioClock(audio);
  clock.load({ audioUrl: '/a/audio?track=2', audioSeek: 'restart' }, 5);
  assert.equal(audio.src, '/a/audio?track=2&start=5');
  assert.equal(clock.time, 5);
  audio.currentTime = 1.5; // 1.5 s into the restarted stream
  assert.equal(clock.time, 6.5);

  // paused: seek only swaps the source
  clock.seek(20);
  assert.equal(audio.src, '/a/audio?track=2&start=20');
  assert.equal(clock.time, 20);
  assert.equal(audio.plays, 0);

  // playing: seek keeps playing
  audio.paused = false;
  audio.currentTime = 2;
  assert.equal(clock.time, 22);
  clock.seek(3);
  assert.equal(audio.src, '/a/audio?track=2&start=3', 'seek re-derives from the original url, not the previous start');
  assert.equal(audio.plays, 1);
  assert.equal(audio.paused, false);
  assert.equal(clock.time, 3);
});

test('restart mode: playbackRate survives a reload', () => {
  const audio = fakeAudio();
  const clock = new AudioClock(audio);
  clock.load({ audioUrl: '/a', audioSeek: 'restart' }, 0);
  clock.playbackRate = 1.5;
  assert.equal(audio.playbackRate, 1.5);
  clock.seek(10);
  assert.equal(audio.playbackRate, 1.5);
});

test('play/pause/paused/ended/reset', async () => {
  const audio = fakeAudio();
  const clock = new AudioClock(audio);
  clock.load({ audioUrl: '/a', audioSeek: 'restart' }, 4);
  assert.equal(clock.paused, true);
  await clock.play();
  assert.equal(clock.paused, false);
  clock.pause();
  assert.equal(clock.paused, true);
  audio.ended = true;
  assert.equal(clock.ended, true);
  clock.reset();
  assert.equal(audio.src, '');
  assert.equal(audio.loads, 1);
  assert.equal(clock.time, 0);
});
