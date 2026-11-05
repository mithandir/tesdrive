const SETTINGS_KEY = 'td.settings';
const HISTORY_KEY = 'td.history';
const HISTORY_MAX = 100;
const DEFAULTS = {
  engine: 'auto', quality: 720, volume: 1, speed: 1, provider: null, subtitleLang: null,
  skipCategories: ['sponsor', 'selfpromo', 'interaction'],
};

export function createStorage(backend = globalThis.localStorage) {
  const read = (key, fallback) => {
    try {
      const raw = backend.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const write = (key, value) => {
    try { backend.setItem(key, JSON.stringify(value)); } catch { /* quota / private mode */ }
  };

  const getSettings = () => ({ ...DEFAULTS, ...read(SETTINGS_KEY, {}) });
  const getHistory = () => {
    const h = read(HISTORY_KEY, []);
    return Array.isArray(h) ? h : [];
  };

  return {
    getSettings,
    saveSettings(partial) {
      const next = { ...getSettings(), ...partial };
      write(SETTINGS_KEY, next);
      return next;
    },
    getHistory,
    recordHistory(item, position) {
      const rest = getHistory().filter((h) => !(h.provider === item.provider && h.id === item.id));
      const prev = getHistory().find((h) => h.provider === item.provider && h.id === item.id);
      const entry = { ...prev, ...item, lastPosition: position, updatedAt: Date.now() };
      write(HISTORY_KEY, [entry, ...rest].slice(0, HISTORY_MAX));
    },
    getPosition(provider, id) {
      return getHistory().find((h) => h.provider === provider && h.id === id)?.lastPosition ?? 0;
    },
    clearHistory() { write(HISTORY_KEY, []); },
  };
}

export const storage = globalThis.localStorage ? createStorage(globalThis.localStorage) : null;
