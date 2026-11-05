import { h, clear } from '../dom.js';
import { detectEngine } from '../player/detect.js';
import { SEGMENT_CATEGORIES } from '../player/segments.js';

const ENGINE_NAMES = { webcodecs: 'WebCodecs', mpeg1: 'MPEG1' };

export async function render(root, route, ctx) {
  const settings = ctx.storage.getSettings();
  const detected = await detectEngine('auto', { videoCodec: 'avc1.4d401f', width: 1280, height: 720 });
  let providers = [];
  try { providers = await ctx.api.providers(); } catch (err) { ctx.showBanner(err.message); }

  const notice = route.query.yt === 'connected' ? h('div', { class: 'notice ok', role: 'status' }, 'YouTube connected.')
    : route.query.yt === 'error' ? h('div', { class: 'notice bad', role: 'alert' }, 'Connecting YouTube failed. Please try again.') : null;

  const providerPanel = h('section', { class: 'panel' });
  const disconnect = { youtube: () => ctx.api.disconnectYouTube(), jellyfin: () => ctx.api.disconnectJellyfin() };

  function loginForm() {
    const field = (label, props) => {
      const input = h('input', {
        class: 'text-input', 'aria-label': label, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', ...props,
      });
      return { input, el: h('label', { class: 'field' }, h('span', null, label), input) };
    };
    const url = field('Server URL', { type: 'url', name: 'url', placeholder: 'http://jellyfin.local:8096', inputmode: 'url' });
    const user = field('Username', { type: 'text', name: 'username' });
    const pass = field('Password', { type: 'password', name: 'password' });
    const error = h('div', { class: 'notice bad', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'btn primary big' }, 'Connect');
    let busy = false;
    return h('form', {
      class: 'login-form',
      onSubmit: async (e) => {
        e.preventDefault();
        if (busy) return;
        busy = true;
        submit.disabled = true;
        error.hidden = true;
        try {
          await ctx.api.jellyfinLogin({ url: url.input.value.trim(), username: user.input.value.trim(), password: pass.input.value });
          providers = await ctx.api.providers();
          drawProviders();
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          pass.input.value = '';
        } finally {
          busy = false;
          submit.disabled = false;
        }
      },
    }, url.el, user.el, pass.el, error, h('div', { class: 'btn-row' }, submit));
  }

  function drawProviders() {
    clear(providerPanel);
    providerPanel.append(h('h2', null, 'Accounts'));
    for (const p of providers) {
      let action = null;
      if (!p.connected && p.connectUrl && !p.error) {
        action = h('a', { class: 'btn primary', href: p.connectUrl }, `Connect ${p.name}`);
      } else if (p.connected && disconnect[p.id]) {
        action = h('button', {
          type: 'button', class: 'btn danger',
          onClick: async () => {
            try { await disconnect[p.id](); providers = await ctx.api.providers(); drawProviders(); } catch (err) { ctx.showBanner(err.message); }
          },
        }, 'Disconnect');
      }
      const detail = p.error ?? (p.connected ? p.account : null);
      providerPanel.append(h('div', { class: 'setting-row', 'data-provider': p.id },
        h('div', { class: 'setting-label' }, h('b', null, p.name), detail ? h('span', null, detail) : null),
        h('span', { class: `pill ${p.connected ? 'ok' : 'bad'}` }, p.connected ? '✓ Connected' : 'Not connected'),
        action));
      if (!p.connected && p.loginForm) providerPanel.append(loginForm());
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

  const skipping = new Set(settings.skipCategories ?? []);
  const sponsorBlock = h('section', { class: 'panel' },
    h('h2', null, 'SponsorBlock'),
    h('div', { class: 'setting-row' },
      h('div', { class: 'setting-label' }, h('b', null, 'Skip automatically'),
        h('span', null, 'Community-marked parts of YouTube videos are skipped while playing.'))),
    h('div', { class: 'check-grid' }, SEGMENT_CATEGORIES.map((c) => h('label', { class: 'check' },
      h('input', {
        type: 'checkbox', checked: skipping.has(c.id),
        onChange: (e) => {
          if (e.target.checked) skipping.add(c.id); else skipping.delete(c.id);
          ctx.storage.saveSettings({ skipCategories: SEGMENT_CATEGORIES.map((x) => x.id).filter((id) => skipping.has(id)) });
        },
      }),
      h('i', { class: 'swatch', style: `background:${c.color}` }),
      h('span', null, c.label)))));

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

  root.append(h('h1', { class: 'view-title' }, 'Settings'), ...(notice ? [notice] : []), providerPanel, playback, sponsorBlock, tools);
  return () => {};
}
