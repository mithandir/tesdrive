import { h } from '../dom.js';
import { icon } from '../components/icons.js';
import { createKeypad } from '../components/keypad.js';

export async function render(root, _route, ctx) {
  const input = h('input', {
    class: 'pin-input', type: 'password', inputmode: 'none', autocomplete: 'off',
    'aria-label': 'PIN', placeholder: '• • • •', maxlength: '128',
  });
  const hint = h('div', { class: 'pin-hint', role: 'status' });
  let busy = false;

  async function submit() {
    const pin = input.value;
    if (busy || !pin) return;
    busy = true;
    hint.textContent = '';
    try {
      await ctx.api.login(pin);
      ctx.onAuthenticated();
    } catch (err) {
      hint.textContent = err.status === 429 || err.code === 'busy'
        ? 'Too many attempts, wait a minute'
        : err.code === 'unauthorized' ? 'Wrong PIN' : err.message;
      input.value = '';
      card.classList.remove('shake');
      void card.offsetWidth; // restart the animation
      card.classList.add('shake');
    } finally {
      busy = false;
    }
  }

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  const keypad = createKeypad({
    onDigit: (d) => { input.value += d; },
    onBackspace: () => { input.value = input.value.slice(0, -1); },
    onSubmit: submit,
  });
  const kbToggle = h('button', {
    type: 'button', class: 'btn', onClick: () => { input.inputMode = 'text'; input.focus(); },
  }, 'Use keyboard');

  const card = h('form', { class: 'pin-card', onSubmit: (e) => e.preventDefault() },
    h('h1', null, h('span', { class: 'brand-mark', html: icon('play', 24) }), 'tes-drive'),
    h('div', { class: 'pin-sub' }, 'Enter your PIN to unlock'),
    input, hint, keypad, kbToggle);

  root.append(h('div', { class: 'pin-screen' }, card));
  return () => {};
}
