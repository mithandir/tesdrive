import { GoogleAuth } from "./oauth.js";
import { AppError } from "../../errors.js";
import type { MediaItem, Channel } from "../types.js";
export function parseIsoDuration(s: string) {
  const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(
    s,
  );
  return m
    ? Number(m[1] ?? 0) * 86400 +
        Number(m[2] ?? 0) * 3600 +
        Number(m[3] ?? 0) * 60 +
        Number(m[4] ?? 0)
    : 0;
}
export function toMediaItem(v: any): MediaItem {
  const s = v.snippet ?? {};
  return {
    id: v.id,
    title: s.title ?? "",
    channelTitle: s.channelTitle,
    channelId: s.channelId,
    thumbnail: s.thumbnails?.medium?.url ?? s.thumbnails?.default?.url,
    publishedAt: s.publishedAt,
    duration: parseIsoDuration(v.contentDetails?.duration ?? ""),
    live: !!s.liveBroadcastContent && s.liveBroadcastContent !== "none",
  };
}
export class YouTubeApi {
  constructor(
    private auth: GoogleAuth,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  async get(
    path: string,
    params: Record<string, string | number | undefined>,
  ): Promise<any> {
    const u = new URL(path, "https://www.googleapis.com/youtube/v3/");
    for (const [k, v] of Object.entries(params))
      if (v !== undefined) u.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.auth.getAccessToken(attempt === 1);
      let r: Response;
      try {
        r = await this.fetchImpl(u, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new AppError("upstream_error", "YouTube API unavailable");
      }
      if (r.status === 401 && attempt === 0) continue;
      const data = (await r.json().catch(() => ({}))) as any;
      if (
        r.status === 404 &&
        data.error?.errors?.[0]?.reason === "playlistNotFound"
      )
        // Channels without public uploads have no uploads playlist
        return { items: [] };
      if (!r.ok)
        throw new AppError(
          "upstream_error",
          data.error?.message ?? "YouTube API failed",
        );
      return data;
    }
  }
  async subscriptionsAll(): Promise<Channel[]> {
    const result: Channel[] = [];
    let pageToken: string | undefined;
    do {
      const data = await this.get("subscriptions", {
        mine: "true",
        part: "snippet",
        maxResults: 50,
        pageToken,
      });
      for (const v of data.items ?? [])
        result.push({
          id: v.snippet.resourceId.channelId,
          title: v.snippet.title,
          thumbnail:
            v.snippet.thumbnails?.medium?.url ??
            v.snippet.thumbnails?.default?.url,
        });
      pageToken = data.nextPageToken;
    } while (pageToken);
    return result.sort((a, b) => a.title.localeCompare(b.title));
  }
  async uploads(channelId: string, maxResults: number, pageToken?: string) {
    return this.get("playlistItems", {
      playlistId: "UU" + channelId.slice(2),
      part: "contentDetails,snippet",
      maxResults,
      pageToken,
    });
  }
  async videos(ids: string[]): Promise<MediaItem[]> {
    const result: MediaItem[] = [];
    ids = [...new Set(ids)];
    for (let i = 0; i < ids.length; i += 50) {
      const data = await this.get("videos", {
        id: ids.slice(i, i + 50).join(","),
        part: "contentDetails,snippet,liveStreamingDetails",
      });
      result.push(...(data.items ?? []).map(toMediaItem));
    }
    return result;
  }
  async search(q: string, pageToken?: string) {
    return this.get("search", {
      q,
      pageToken,
      type: "video",
      part: "snippet",
      maxResults: 25,
    });
  }
}
