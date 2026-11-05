import { createHash } from "node:crypto";
import type { SkipSegment } from "../types.js";
// Categories the client can choose to skip; the client filters by the user's selection.
export const SKIP_CATEGORIES = ["sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "filler", "music_offtopic"];
const TTL_MS = 3600000;
// SponsorBlock community segments. Lookups use a 4-character SHA-256 prefix (k-anonymity),
// so the service never learns the exact video. Failures mean "no segments": playback never depends on it.
export class SponsorBlock {
  private cache = new Map<string, { at: number; segments: SkipSegment[] }>();
  constructor(
    private base: string | null,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  async segments(id: string): Promise<SkipSegment[]> {
    if (!this.base) return [];
    const hit = this.cache.get(id);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.segments;
    const prefix = createHash("sha256").update(id).digest("hex").slice(0, 4);
    const u = new URL(`/api/skipSegments/${prefix}`, this.base);
    u.searchParams.set("categories", JSON.stringify(SKIP_CATEGORIES));
    u.searchParams.set("actionTypes", JSON.stringify(["skip"]));
    let segments: SkipSegment[] = [];
    try {
      const r = await this.fetchImpl(u, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const video = ((await r.json()) as any[]).find((v) => v?.videoID === id);
        segments = (video?.segments ?? [])
          .filter((s: any) => s.actionType === "skip" && Array.isArray(s.segment))
          .map((s: any) => ({ start: Number(s.segment[0]), end: Number(s.segment[1]), category: String(s.category) }))
          .filter((s: SkipSegment) => Number.isFinite(s.start) && s.end - s.start >= 0.5)
          .sort((a: SkipSegment, b: SkipSegment) => a.start - b.start);
      } else if (r.status !== 404) {
        await r.body?.cancel();
        return []; // transient; retry next time
      }
    } catch {
      return [];
    }
    if (this.cache.size >= 500) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(id, { at: Date.now(), segments });
    return segments;
  }
}
