import { h } from '../dom.js';
import { icon } from '../components/icons.js';
import { formatDuration } from '../format.js';
import { categoryOf } from './segments.js';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const HIDE_AFTER_MS = 4000;

// Overlay controls for the player. `player` is a Player (see player.js).
// Returns { el, setInfo, setPlaying, setBusy, showError, clearError, dispose }.
export function createControls(root, player, { onBack, onQuality, onAudioTrack, onSubtitle, onRetry, onSwitchEngine }) {
  let info = null;
  let playing = false;
  let scrubbing = false;
  let hideTimer = 0;
  let ended = false;

  // --- top row
  const title = h('div', { class: 'ctl-title' });
  const badge = h('div', { class: 'engine-badge', title: 'Video engine' });
  const top = h('div', { class: 'ctl-top' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Back', onClick: onBack, html: icon('back', 36) }),
    title, badge);

  // --- center row
  const playBtn = h('button', { type: 'button', class: 'ctl-round main', 'aria-label': 'Play', onClick: () => togglePlay() });
  const back10 = h('button', {
    type: 'button', class: 'ctl-round seek', 'aria-label': 'Back 10 seconds',
    onClick: () => player.seek(player.currentTime - 10), html: `${icon('skipBack', 44)}<span class="seek-label">10</span>`,
  });
  const fwd10 = h('button', {
    type: 'button', class: 'ctl-round seek', 'aria-label': 'Forward 10 seconds',
    onClick: () => player.seek(player.currentTime + 10), html: `${icon('skipForward', 44)}<span class="seek-label">10</span>`,
  });
  const center = h('div', { class: 'ctl-center' }, back10, playBtn, fwd10);

  // --- bottom row
  const fill = h('div', { class: 'progress-fill' });
  const thumb = h('div', { class: 'progress-thumb' });
  const tip = h('div', { class: 'progress-tip', hidden: true });
  const markers = h('div', { class: 'progress-segments' });
  const track = h('div', { class: 'progress-track' }, markers, fill, thumb);
  const progress = h('div', {
    class: 'progress', role: 'slider', 'aria-label': 'Seek', tabindex: '0', 'aria-valuemin': '0',
  }, track, tip);
  const time = h('div', { class: 'time' }, '0:00 / 0:00');

  const volume = h('input', {
    type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': 'Volume',
    value: String(player.audio.volume),
    onInput: (e) => player.setVolume(Number(e.target.value)),
  });
  const audioSel = h('select', {
    class: 'ctl-select', 'aria-label': 'Audio track',
    onChange: (e) => onAudioTrack?.(Number(e.target.value)),
  });
  const subtitleSel = h('select', {
    class: 'ctl-select', 'aria-label': 'Subtitles',
    onChange: (e) => onSubtitle?.(e.target.value === '' ? null : Number(e.target.value)),
  });
  const audioField = h('div', { class: 'ctl-field', hidden: true }, h('span', null, 'Audio'), audioSel);
  const subtitleField = h('div', { class: 'ctl-field', hidden: true }, h('span', null, 'CC'), subtitleSel);
  const qualitySel = h('select', { class: 'ctl-select', 'aria-label': 'Quality', onChange: (e) => onQuality(Number(e.target.value)) });
  const speedSel = h('select', {
    class: 'ctl-select', 'aria-label': 'Speed',
    onChange: (e) => player.setSpeed(Number(e.target.value)),
  }, SPEEDS.map((s) => h('option', { value: s, selected: s === 1 }, `${s}×`)));
  const fsBtn = document.documentElement.requestFullscreen
    ? h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': 'Fullscreen', html: icon('fullscreen', 32),
      onClick: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}),
    }) : null;
  const bottom = h('div', { class: 'ctl-bottom' },
    progress,
    h('div', { class: 'ctl-row' }, time, h('div', { class: 'ctl-spacer' }),
      h('div', { class: 'vol' }, h('span', { html: icon('volume', 30) }), volume),
      audioField, subtitleField, qualitySel, speedSel, fsBtn));

  const controls = h('div', { class: 'controls', hidden: true }, top, center, bottom);

  // --- overlays
  const spinner = h('div', { class: 'player-overlay player-spinner', hidden: true },
    h('div', { class: 'spinner', role: 'status', 'aria-label': 'Loading' }));
  const errorMsg = h('h1', { role: 'alert' });
  const errorOverlay = h('div', { class: 'player-overlay player-error', hidden: true },
    h('div', { class: 'start-card' }, errorMsg,
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary big', onClick: () => onRetry() }, 'Retry'),
        h('button', { type: 'button', class: 'btn big', onClick: () => onSwitchEngine() }, 'Try other engine'),
        h('button', { type: 'button', class: 'btn big', onClick: onBack }, 'Back'))));

  const toast = h('div', { class: 'player-toast', role: 'status', hidden: true });
  let toastTimer = 0;

  root.append(controls, spinner, errorOverlay, toast);

  // --- behaviour
  function togglePlay() {
    show();
    if (playing) { player.pause(); return; }
    if (ended) { ended = false; player.seek(0).then(() => player.play()).catch(() => {}); return; }
    player.play().catch(() => {});
  }

  function show() {
    controls.classList.remove('hidden');
    root.classList.remove('idle');
    clearTimeout(hideTimer);
    if (playing && !scrubbing) hideTimer = setTimeout(hide, HIDE_AFTER_MS);
  }
  function hide() {
    controls.classList.add('hidden');
    root.classList.add('idle');
  }
  const toggleVisibility = () => (controls.classList.contains('hidden') ? show() : (playing ? hide() : show()));

  controls.addEventListener('pointerdown', show);
  controls.addEventListener('click', (e) => {
    if (e.target.closest('button, input, select, .progress')) return;
    toggleVisibility();
  });

  function setPlayIcon() {
    playBtn.innerHTML = icon(playing ? 'pause' : 'play', 64);
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }
  setPlayIcon();

  // scrubbing
  const ratioAt = (e) => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const paintProgress = (ratio) => {
    const pct = `${(ratio * 100).toFixed(2)}%`;
    fill.style.width = pct;
    thumb.style.left = pct;
  };
  progress.addEventListener('pointerdown', (e) => {
    if (!player.duration) return;
    scrubbing = true;
    progress.classList.add('scrubbing');
    progress.setPointerCapture(e.pointerId);
    move(e);
  });
  function move(e) {
    const ratio = ratioAt(e);
    paintProgress(ratio);
    tip.hidden = false;
    tip.style.left = `${ratio * track.getBoundingClientRect().width}px`;
    tip.textContent = formatDuration(ratio * player.duration);
    time.textContent = `${formatDuration(ratio * player.duration)} / ${formatDuration(player.duration)}`;
    progress._ratio = ratio;
  }
  progress.addEventListener('pointermove', (e) => { if (scrubbing) move(e); });
  const endScrub = (commit) => {
    if (!scrubbing) return;
    scrubbing = false;
    progress.classList.remove('scrubbing');
    tip.hidden = true;
    if (commit) { ended = false; player.seek(progress._ratio * player.duration).catch(() => {}); }
    show();
  };
  progress.addEventListener('pointerup', () => endScrub(true));
  progress.addEventListener('pointercancel', () => endScrub(false));
  progress.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') player.seek(player.currentTime - 5);
    else if (e.key === 'ArrowRight') player.seek(player.currentTime + 5);
  });

  const tick = setInterval(() => {
    if (scrubbing || !player.duration) return;
    const t = player.currentTime;
    paintProgress(Math.min(1, t / player.duration));
    time.textContent = `${formatDuration(t)} / ${formatDuration(player.duration)}`;
    progress.setAttribute('aria-valuenow', String(Math.round(t)));
    progress.setAttribute('aria-valuemax', String(Math.round(player.duration)));
  }, 200);

  function onKey(e) {
    if (e.target.closest?.('input, select, textarea')) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { player.seek(player.currentTime - 10); show(); }
    else if (e.key === 'ArrowRight') { player.seek(player.currentTime + 10); show(); }
  }
  document.addEventListener('keydown', onKey);

  const onEngine = (e) => {
    badge.textContent = e.detail === 'webcodecs' ? 'WebCodecs' : 'MPEG1';
    badge.classList.toggle('mpeg1', e.detail === 'mpeg1');
    speedSel.hidden = e.detail !== 'webcodecs';
  };
  player.addEventListener('engine', onEngine);

  return {
    el: controls,
    show, hide, toggleVisibility,
    setInfo(i) {
      info = i;
      title.textContent = i.title;
      qualitySel.replaceChildren(...i.qualities.map((q) => h('option', { value: q, selected: q === i.quality }, `${q}p`)));
      qualitySel.hidden = i.qualities.length < 2;
      const audioTracks = i.audioTracks ?? [];
      audioSel.replaceChildren(...audioTracks.map((t) => h('option', { value: t.index, selected: t.index === i.audioTrack }, t.label)));
      audioField.hidden = audioTracks.length < 2;
      const subs = i.subtitles ?? [];
      const chosen = subtitleSel.value;
      subtitleSel.replaceChildren(h('option', { value: '' }, 'Off'),
        ...subs.map((t) => h('option', { value: t.index }, t.label)));
      subtitleSel.value = subs.some((t) => String(t.index) === chosen) ? chosen : '';
      subtitleField.hidden = !subs.length;
      if (player.engineName) onEngine({ detail: player.engineName });
    },
    // Mark skip segments on the seek bar.
    setSegments(segments, duration) {
      markers.replaceChildren(...(duration > 0 ? segments : []).map((s) => h('i', {
        style: `left:${(s.start / duration) * 100}%;width:${((s.end - s.start) / duration) * 100}%;background:${categoryOf(s.category)?.color ?? '#fff'}`,
      })));
    },
    // Short status message over the video (e.g. "Skipped sponsor").
    notify(text) {
      toast.textContent = text;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
    },
    // Reflect the active subtitle track (index or null for Off) in the CC select.
    setSubtitle(index) { subtitleSel.value = index == null ? '' : String(index); },
    setPlaying(p) {
      playing = p;
      if (p) ended = false;
      setPlayIcon();
      show();
    },
    setEnded() { playing = false; ended = true; setPlayIcon(); show(); },
    setBusy(b) { spinner.hidden = !b; },
    showError(message) {
      errorMsg.textContent = message;
      errorOverlay.hidden = false;
      spinner.hidden = true;
      show();
    },
    clearError() { errorOverlay.hidden = true; },
    reveal() { controls.hidden = false; show(); },
    get info() { return info; },
    dispose() {
      clearInterval(tick);
      clearTimeout(hideTimer);
      clearTimeout(toastTimer);
      document.removeEventListener('keydown', onKey);
      player.removeEventListener('engine', onEngine);
    },
  };
}
