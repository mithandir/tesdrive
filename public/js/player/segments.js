// SponsorBlock-style skip segments: { start, end, category } in seconds.
// Colors follow SponsorBlock's own defaults so the seek-bar markers look familiar.
export const SEGMENT_CATEGORIES = [
  { id: 'sponsor', label: 'Sponsor', color: '#00d400' },
  { id: 'selfpromo', label: 'Self-promotion', color: '#ffff00' },
  { id: 'interaction', label: 'Subscribe reminder', color: '#cc00ff' },
  { id: 'intro', label: 'Intro', color: '#00ffff' },
  { id: 'outro', label: 'End cards', color: '#0202ed' },
  { id: 'preview', label: 'Preview / recap', color: '#008fd6' },
  { id: 'filler', label: 'Filler tangent', color: '#7300ff' },
  { id: 'music_offtopic', label: 'Non-music part', color: '#ff9900' },
];
export const DEFAULT_SKIP_CATEGORIES = ['sponsor', 'selfpromo', 'interaction'];
const END_MARGIN = 0.5; // don't bother skipping the last half second of a segment

export const categoryOf = (id) => SEGMENT_CATEGORIES.find((c) => c.id === id);

// The enabled, not yet skipped segment that contains `t`, or null.
export function segmentToSkip(segments, t, enabled, skipped) {
  return segments.find((s) => enabled.includes(s.category) && !skipped.has(s)
    && t >= s.start && t < s.end - END_MARGIN) ?? null;
}

// Polls the player while playing and jumps over enabled segments. Each segment is skipped once,
// so seeking back into one deliberately plays it.
export class SegmentSkipper {
  #timer; #skipped = new Set();

  constructor(player, { segments, enabled, onSkip }) {
    this.#timer = setInterval(() => {
      if (player.paused) return;
      const s = segmentToSkip(segments, player.currentTime, enabled, this.#skipped);
      if (!s) return;
      this.#skipped.add(s);
      player.seek(player.duration ? Math.min(s.end, player.duration) : s.end).catch(() => {});
      onSkip?.(s);
    }, 250);
  }

  dispose() { clearInterval(this.#timer); }
}
