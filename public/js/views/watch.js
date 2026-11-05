import { h, clear } from '../dom.js';
import { icon } from '../components/icons.js';
import { createPlayer } from '../player/player.js';
import { createControls } from '../player/controls.js';
import { SubtitleOverlay, pickDefaultSubtitle } from '../player/subtitles.js';
import { SegmentSkipper, categoryOf } from '../player/segments.js';

const SAVE_EVERY_MS = 5000;
const PROGRESS_EVERY_MS = 10000;

function messageScreen(root, ctx, message, hint, withSettings = false) {
  root.append(h('div', { class: 'fullscreen-msg' },
    h('div', { class: 'start-card' },
      h('h1', null, message), hint ? h('p', null, hint) : null,
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary big', onClick: ctx.back }, 'Back'),
        ...(withSettings ? [h('a', { class: 'btn big', href: '#/settings' }, 'Settings')] : [])))));
}

export async function render(root, route, ctx) {
  const { provider, id } = route.params;
  const settings = ctx.storage.getSettings();
  const watch = h('div', { class: 'watch' });
  root.append(watch);
  watch.append(h('div', { class: 'player-overlay' }, h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' })));

  let info;
  try {
    info = await ctx.api.resolve(provider, id, settings.quality);
  } catch (err) {
    clear(watch);
    if (err.code === 'unauthorized') return () => {};
    const text = {
      unsupported: ['This video can’t be played', err.message],
      not_connected: [`${ctx.providerName(provider)} is not connected`, 'Connect your account in Settings.'],
      not_found: ['Video not found', err.message],
    }[err.code] ?? ['Could not load video', err.message];
    messageScreen(watch, ctx, text[0], text[1], err.code === 'not_connected');
    return () => {};
  }
  clear(watch);

  const stage = h('div', { class: 'player-stage' });
  const startBtn = h('button', {
    type: 'button', class: 'big-play', 'aria-label': 'Play', disabled: true, html: icon('play', 64),
  });
  const startHint = h('p', null, 'Loading…');
  const startOverlay = h('div', { class: 'player-overlay start' },
    h('div', { class: 'start-card' },
      info.thumbnail ? h('div', { class: 'thumb-bg' }, h('img', { src: info.thumbnail, alt: '' })) : null,
      h('h1', null, info.title), startHint, startBtn,
      h('button', { type: 'button', class: 'btn', onClick: ctx.back }, 'Back')));
  watch.append(stage, startOverlay);

  const player = createPlayer(stage, { storage: ctx.storage });
  const subtitles = new SubtitleOverlay(watch, player);
  let currentInfo = info;
  let started = false;
  let state = 'loading';
  let saveTimer = 0;
  let progressTimer = 0;
  let sessionOpen = false; // a 'start' was reported and no 'stop' yet
  let wakeLock = null;

  // Re-resolve (other quality / audio track) and reopen at the current position, keeping the play state.
  async function reopenWith(quality, audioTrack) {
    const t = player.currentTime;
    const wasPlaying = !player.paused;
    controls.setBusy(true);
    try {
      currentInfo = await ctx.api.resolve(provider, id, quality, audioTrack);
      controls.setInfo(currentInfo);
      await player.open(currentInfo, { startAt: t });
      if (wasPlaying) await player.play();
    } catch (err) {
      controls.showError(err.message);
    }
  }

  const controls = createControls(watch, player, {
    onBack: () => { saveNow(); ctx.back(); },
    onQuality: (q) => reopenWith(q, currentInfo.audioTrack),
    onAudioTrack: (index) => reopenWith(currentInfo.quality, index),
    onSubtitle: (index) => chooseSubtitle(currentInfo.subtitles?.find((t) => t.index === index) ?? null, { save: true }),
    onRetry: async () => {
      controls.clearError();
      controls.setBusy(true);
      await player.reopen();
      player.play().catch(() => {});
    },
    onSwitchEngine: async () => {
      controls.clearError();
      controls.setBusy(true);
      await player.switchEngine();
      player.play().catch(() => {});
    },
  });
  stage.addEventListener('click', () => { if (started) controls.toggleVisibility(); });
  controls.setInfo(info);

  function chooseSubtitle(track, { save }) {
    subtitles.setTrack(track);
    controls.setSubtitle(track?.index ?? null);
    if (save) ctx.storage.saveSettings({ subtitleLang: track?.language ?? null });
  }
  chooseSubtitle(pickDefaultSubtitle(info.subtitles, settings.subtitleLang), { save: false });

  // Skip segments (SponsorBlock for YouTube) load alongside playback; without them the video just plays.
  let skipper = null;
  let disposed = false;
  const enabled = settings.skipCategories ?? [];
  if (enabled.length) {
    ctx.api.segments(provider, id).then(({ segments }) => {
      const active = segments.filter((s) => enabled.includes(s.category));
      if (disposed || !active.length) return;
      controls.setSegments(active, info.duration);
      skipper = new SegmentSkipper(player, {
        segments: active, enabled,
        onSkip: (s) => controls.notify(`Skipped ${(categoryOf(s.category)?.label ?? s.category).toLowerCase()}`),
      });
    }).catch(() => {});
  }

  // Fire-and-forget progress sync (providers without reportProgress ignore it server-side).
  function report(event) {
    ctx.api.progress(provider, { id, position: Math.max(0, player.currentTime), event }).catch(() => {});
  }
  function stopProgress() {
    clearInterval(progressTimer); progressTimer = 0;
    if (sessionOpen) { sessionOpen = false; report('stop'); }
  }

  const entry = () => ({
    provider, id, title: currentInfo.title, channelTitle: currentInfo.channelTitle,
    thumbnail: currentInfo.thumbnail, duration: currentInfo.duration,
  });
  function saveNow() {
    if (!started) return;
    ctx.storage.recordHistory(entry(), player.currentTime);
  }

  async function holdWakeLock() {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* unsupported / denied */ }
  }
  const releaseWakeLock = () => { wakeLock?.release?.().catch(() => {}); wakeLock = null; };

  player.addEventListener('state', (e) => {
    state = e.detail;
    controls.setBusy(state === 'loading' || state === 'buffering');
    if (state === 'playing') {
      controls.clearError();
      controls.setPlaying(true);
      if (!saveTimer) saveTimer = setInterval(saveNow, SAVE_EVERY_MS);
      if (!sessionOpen) { sessionOpen = true; report('start'); }
      if (!progressTimer) progressTimer = setInterval(() => report('progress'), PROGRESS_EVERY_MS);
      if (!wakeLock) holdWakeLock();
    } else if (state === 'paused') {
      controls.setPlaying(false);
      saveNow();
      clearInterval(saveTimer); saveTimer = 0;
      clearInterval(progressTimer); progressTimer = 0;
      if (sessionOpen) report('pause');
      releaseWakeLock();
    } else if (state === 'ended') {
      controls.setEnded();
      saveNow();
      clearInterval(saveTimer); saveTimer = 0;
      stopProgress();
      releaseWakeLock();
    }
  });
  player.addEventListener('error', (e) => controls.showError(e.detail));

  // Resume position
  const resumable = (t) => t > 10 && t < info.duration - 30;
  const saved = ctx.storage.getPosition(provider, id);
  const startAt = resumable(info.resumePosition) ? info.resumePosition : (resumable(saved) ? saved : 0);

  const ready = player.open(info, { startAt }).then(() => {
    if (state === 'error') { startHint.textContent = 'Could not start this video.'; return; }
    startHint.textContent = startAt ? `Resumes at ${Math.floor(startAt / 60)}:${String(Math.floor(startAt % 60)).padStart(2, '0')}` : 'Ready';
    startBtn.disabled = false;
  });

  startBtn.addEventListener('click', async () => {
    started = true;
    startOverlay.hidden = true;
    controls.reveal();
    ctx.storage.recordHistory(entry(), startAt);
    try {
      await ready;
      await player.play();
    } catch (err) {
      controls.showError(err?.message ?? String(err));
    }
  });
  ready.catch((err) => controls.showError(err?.message ?? String(err)));

  const onVisibility = () => { if (document.hidden) saveNow(); };
  document.addEventListener('visibilitychange', onVisibility);
  const onPageHide = () => { saveNow(); stopProgress(); };
  window.addEventListener('pagehide', onPageHide);

  return () => {
    disposed = true;
    skipper?.dispose();
    saveNow();
    clearInterval(saveTimer);
    stopProgress();
    releaseWakeLock();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    controls.dispose();
    subtitles.dispose();
    player.destroy();
  };
}
