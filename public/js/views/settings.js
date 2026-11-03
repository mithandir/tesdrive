import { h, clear } from '../dom.js';
import { detectEngine } from '../player/detect.js';

const ENGINE_NAMES = { webcodecs: 'WebCodecs', mpeg1: 'MPEG1' };

export async function render(root, route, ctx) {
  const settings = ctx.storage.getSettings();
  const detected = await detectEngine('auto', { videoCodec: 'avc1.4d401f', width: 1280, height: 720 });
  let providers = [];
  try { providers = await ctx.api.providers(); } catch (err) { ctx.showBanner(err.message); }

  const notice = route.query.yt === 'connected' ? h('div', { class: 'notice ok', role: 'status' }, 'YouTube connected.')
    : route.query.yt === 'error' ? h('div', { class: 'notice bad', role: 'alert' }, 'Connecting YouTube failed. Please try again.') : null;

  const providerPanel = h('section', { class: 'panel' });
  function drawProviders() {
    clear(providerPanel);
    providerPanel.append(h('h2', null, 'Accounts'));
    for (const p of providers) {
      let action = null;
      if (!p.connected && p.connectUrl && !p.error) {
        action = h('a', { class: 'btn primary', href: p.connectUrl }, `Connect ${p.name}`);
      } else if (p.connected && p.id === 'youtube') {
        action = h('button', {
          type: 'button', class: 'btn danger',
          onClick: async () => {
            try { await ctx.api.disconnectYouTube(); p.connected = false; drawProviders(); } catch (err) { ctx.showBanner(err.message); }
          },
        }, 'Disconnect');
      }
      providerPanel.append(h('div', { class: 'setting-row' },
        h('div', { class: 'setting-label' }, h('b', null, p.name), p.error ? h('span', null, p.error) : null),
        h('span', { class: `pill ${p.connected ? 'ok' : 'bad'}` }, p.connected ? '✓ Connected' : 'Not connected'),
        action));
    }
  }
  drawProviders();

  const select = (value, options, onChange, label) => {
    const el = h('select', { class: 'select', 'aria-label': label, onChange: (e) => onChange(e.target.value) },
      options.map(([v, text]) => h('option', { value: v, selected: String(v) === String(value) }, text)));
    return el;
  };

  const playback = h('section', { class: 'panel' },
    h('h2', null, 'Playback'),
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-label' }, h('b', null, 'Video engine'),
        h('span', null, 'WebCodecs is smoother; MPEG1 is the fallback for browsers without it.')),
      select(settings.engine, [
        ['auto', `Auto (detected: ${ENGINE_NAMES[detected]})`], ['webcodecs', 'WebCodecs'], ['mpeg1', 'MPEG1'],
      ], (v) => ctx.storage.saveSettings({ engine: v }), 'Video engine')),
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-label' }, h('b', null, 'Default quality'), h('span', null, 'Used when a video starts.')),
      select(settings.quality, [[360, '360p'], [480, '480p'], [720, '720p'], [1080, '1080p']],
        (v) => ctx.storage.saveSettings({ quality: Number(v) }), 'Default quality')));

  const tools = h('section', { class: 'panel' },
    h('h2', null, 'Device'),
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-label' }, h('b', null, 'Capability probe'), h('span', null, 'Check what this browser can decode.')),
      h('a', { class: 'btn', href: '/probe/' }, 'Open probe')),
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-label' }, h('b', null, 'Log out'), h('span', null, 'Locks the app on this device.')),
      h('button', {
        type: 'button', class: 'btn danger',
        onClick: async () => { try { await ctx.api.logout(); } finally { ctx.onLoggedOut(); } },
      }, 'Log out')));

  root.append(h('h1', { class: 'view-title' }, 'Settings'), ...(notice ? [notice] : []), providerPanel, playback, tools);
  return () => {};
}
