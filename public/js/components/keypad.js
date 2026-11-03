import { h } from '../dom.js';
import { icon } from './icons.js';

// Numeric keypad: 1-9, backspace, 0, submit. Calls the handlers; owns no state.
export function createKeypad({ onDigit, onBackspace, onSubmit }) {
  const key = (label, cls, onClick, aria) =>
    h('button', { type: 'button', class: `key ${cls}`.trim(), 'aria-label': aria ?? label, onClick }, label);
  const iconKey = (name, cls, onClick, aria) =>
    h('button', { type: 'button', class: `key ${cls}`.trim(), 'aria-label': aria, onClick, html: icon(name, 36) });
  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => key(String(d), '', () => onDigit(String(d))));
  return h('div', { class: 'keypad' },
    digits,
    iconKey('backspace', 'muted', onBackspace, 'Delete'),
    key('0', '', () => onDigit('0')),
    iconKey('check', 'go', onSubmit, 'Unlock'));
}
