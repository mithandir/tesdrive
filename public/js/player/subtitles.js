// WebVTT subtitles drawn as a DOM overlay above the canvas. parseVtt / pickDefaultSubtitle /
// activeCueText are pure so they can be unit-tested in Node.

const TS = '(?:(\\d+):)?(\\d{1,2}):(\\d{2})[.,](\\d{3})';
const TIMING = new RegExp(`^\\s*${TS}\\s*-->\\s*${TS}`);

const toSeconds = (h, m, s, ms) => (Number(h ?? 0) * 3600) + (Number(m) * 60) + Number(s) + (Number(ms) / 1000);

const ENTITIES = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&lrm;': '', '&rlm;': '', '&amp;': '&' };

export function parseVtt(text) {
  const blocks = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const first = lines[0].trim();
    if (/^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(first)) continue;
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const m = TIMING.exec(lines[at]);
    if (!m) continue;
    const body = lines.slice(at + 1).join('\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:lt|gt|quot|#39|nbsp|lrm|rlm|amp);/g, (e) => ENTITIES[e])
      .trim();
    if (!body) continue;
    cues.push({ start: toSeconds(m[1], m[2], m[3], m[4]), end: toSeconds(m[5], m[6], m[7], m[8]), text: body });
  }
  return cues;
}

// Subtitle track to enable when a video opens: the saved language, else a forced track, else Off (null).
export function pickDefaultSubtitle(tracks, lang) {
  if (!tracks?.length) return null;
  if (lang) {
    const want = String(lang).toLowerCase();
    const hit = tracks.find((t) => t.language && t.language.toLowerCase() === want);
    if (hit) return hit;
  }
  return tracks.find((t) => t.forced) ?? null;
}

export function activeCueText(cues, t) {
  let out = '';
  for (const c of cues) {
    if (t >= c.start && t < c.end) out += (out ? '\n' : '') + c.text;
  }
  return out;
}

export class SubtitleOverlay {
  #el; #span; #player; #cues = []; #raf = 0; #token = 0; #shown = ''; #disposed = false;

  constructor(container, player) {
    this.#player = player;
    this.#span = document.createElement('span');
    this.#el = document.createElement('div');
    this.#el.className = 'subtitle-overlay';
    this.#el.setAttribute('aria-live', 'off');
    this.#el.hidden = true;
    this.#el.append(this.#span);
    container.append(this.#el);
  }

  get element() { return this.#el; }

  // track: a SubtitleTrack from PlaybackInfo, or null for Off.
  async setTrack(track) {
    const token = ++this.#token;
    cancelAnimationFrame(this.#raf);
    this.#cues = [];
    this.#paint('');
    if (!track) return;
    let cues = [];
    try {
      const res = await fetch(track.url, { credentials: 'same-origin' });
      if (res.ok) cues = parseVtt(await res.text());
    } catch { /* subtitles are optional; stay empty */ }
    if (token !== this.#token || this.#disposed) return;
    this.#cues = cues;
    this.#loop();
  }

  #loop = () => {
    this.#paint(activeCueText(this.#cues, this.#player.currentTime));
    this.#raf = requestAnimationFrame(this.#loop);
  };

  #paint(text) {
    if (text === this.#shown) return;
    this.#shown = text;
    this.#span.textContent = text;
    this.#el.hidden = !text;
  }

  dispose() {
    this.#disposed = true;
    this.#token++;
    cancelAnimationFrame(this.#raf);
    this.#el.remove();
  }
}
