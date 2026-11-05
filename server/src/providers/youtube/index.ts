import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Config } from "../../config.js";
import { sign, verify, safeEqual } from "../../crypto.js";
import { verifySessionValue, SESSION_COOKIE } from "../../auth/session.js";
import { AppError } from "../../errors.js";
import type { Provider, MediaItem, Page, PlaybackInfo, Channel } from "../types.js";
import { GoogleAuth } from "./oauth.js";
import { YouTubeApi } from "./api.js";
import { YtDlp } from "./ytdlp.js";
import { selectFormats } from "./formats.js";
import { SponsorBlock } from "./sponsorblock.js";
function offset(s?: string) {
  if (s !== undefined && !/^\d+$/.test(s))
    throw new AppError("bad_request", "Invalid page token");
  const n = Number(s ?? 0);
  if (!Number.isSafeInteger(n))
    throw new AppError("bad_request", "Invalid page token");
  return n;
}
function page<T>(items: T[], token: string | undefined, size: number): Page<T> {
  const n = offset(token);
  return {
    items: items.slice(n, n + size),
    ...(n + size < items.length ? { nextPageToken: String(n + size) } : {}),
  };
}
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (x: T) => Promise<R>,
) {
  const result: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        result[i] = await fn(items[i]);
      }
    }),
  );
  return result;
}
// Channel avatars are served same-origin so browsers or DNS blockers that refuse Google's image hosts still show them
const AVATAR_HOSTS = ["yt3.ggpht.com", "yt3.googleusercontent.com"];
// Shorts are at most 3 minutes long; only those candidates need the URL check
const SHORT_MAX_SECONDS = 180;
export class YouTubeProvider implements Provider {
  id = "youtube";
  name = "YouTube";
  private feedCache?: {
    at: number;
    items: MediaItem[];
    subs: Channel[];
    newest: Map<string, string>;
  };
  private avatars = new Map<string, string>();
  private searches = new Map<string, { at: number; page: Page<MediaItem> }>();
  constructor(
    private config: Config,
    private auth: GoogleAuth,
    private api: YouTubeApi,
    private ytdlp: YtDlp,
    private warn: (e: unknown) => void = () => {},
    private sponsorBlock = new SponsorBlock(null),
  ) {}
  async status() {
    return {
      id: this.id,
      name: this.name,
      connected: await this.auth.isConnected(),
      connectUrl: "/api/youtube/oauth/start",
      ...(!this.config.google
        ? { error: "GOOGLE_CLIENT_ID not configured" }
        : {}),
    };
  }
  private async withoutShorts(items: MediaItem[]) {
    const short = await mapLimit(items, 8, (v) =>
      (v.duration ?? 0) > 0 && (v.duration ?? 0) <= SHORT_MAX_SECONDS
        ? this.api.isShort(v.id)
        : Promise.resolve(false),
    );
    return items.filter((_, i) => !short[i]);
  }
  private async connected() {
    if (!(await this.auth.isConnected()))
      throw new AppError("not_connected", "Connect YouTube");
  }
  async feed(token?: string) {
    await this.connected();
    offset(token);
    return page((await this.latest()).items, token, 30);
  }
  // Latest uploads of every subscription, cached for 10 minutes; shared by feed and subscriptions
  private async latest() {
    if (!this.feedCache || Date.now() - this.feedCache.at >= 600000) {
      const subs = await this.api.subscriptionsAll();
      // One failing channel must not take down the whole feed
      let failure: unknown;
      const groups = await mapLimit(subs, 8, async (ch) => {
        try {
          const uploads = await this.api.uploads(ch.id, 5);
          return await this.withoutShorts(
            await this.api.videos(
              (uploads.items ?? [])
                .map((v: any) => v.contentDetails?.videoId)
                .filter(Boolean),
            ),
          );
        } catch (e) {
          if (e instanceof AppError && e.code === "not_connected") throw e;
          failure = e;
          this.warn(e);
          return [];
        }
      });
      if (failure && groups.every((g) => !g.length)) throw failure;
      const unique = new Map(
        groups
          .flat()
          .filter((v) => !v.live)
          .map((v) => [v.id, v]),
      );
      const newest = new Map<string, string>();
      groups.forEach((g, i) => {
        const at = g.map((v) => v.publishedAt ?? "").sort().at(-1);
        if (at) newest.set(subs[i].id, at);
      });
      this.feedCache = {
        at: Date.now(),
        items: [...unique.values()].sort((a, b) =>
          (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""),
        ),
        subs,
        newest,
      };
    }
    return this.feedCache;
  }
  async subscriptions(token?: string) {
    await this.connected();
    let subs: Channel[], newest = new Map<string, string>();
    try {
      ({ subs, newest } = await this.latest());
    } catch (e) {
      // Without upload dates the list stays usable in alphabetical order
      if (e instanceof AppError && e.code === "not_connected") throw e;
      subs = await this.api.subscriptionsAll();
    }
    // Most recent upload first; channels without regular uploads last, alphabetically
    const sorted = [...subs].sort(
      (a, b) =>
        (newest.get(b.id) ?? "").localeCompare(newest.get(a.id) ?? "") ||
        a.title.localeCompare(b.title),
    );
    const items = sorted.map((ch) => {
      if (!ch.thumbnail) return ch;
      this.avatars.set(ch.id, ch.thumbnail);
      return { ...ch, thumbnail: `/api/p/youtube/image/${ch.id}?w=240` };
    });
    return page(items, token, 50);
  }
  async image(id: string, _type: string, width: number) {
    if (!/^UC[\w-]{22}$/.test(id))
      throw new AppError("bad_request", "Invalid channel id");
    await this.connected();
    let url = this.avatars.get(id) ?? (await this.api.channelThumbnail(id));
    if (!url || !URL.canParse(url) || !AVATAR_HOSTS.includes(new URL(url).hostname))
      throw new AppError("not_found", "Channel image unavailable");
    this.avatars.set(id, url);
    url = url.replace(/=s\d+/, `=s${width}`);
    return { url, headers: {} };
  }
  async channel(id: string, token?: string) {
    await this.connected();
    const data = await this.api.uploads(id, 30, token);
    return {
      items: await this.withoutShorts(
        await this.api.videos(
          (data.items ?? []).map((v: any) => v.contentDetails.videoId),
        ),
      ),
      nextPageToken: data.nextPageToken,
    };
  }
  async search(q: string, token?: string) {
    await this.connected();
    const key = JSON.stringify([q, token]);
    const hit = this.searches.get(key);
    if (hit && Date.now() - hit.at < 600000) return hit.page;
    const data = await this.api.search(q, token);
    const result = {
      items: await this.withoutShorts(
        await this.api.videos(
          (data.items ?? []).map((v: any) => v.id.videoId),
        ),
      ),
      nextPageToken: data.nextPageToken,
    };
    if (this.searches.size >= 100)
      this.searches.delete(this.searches.keys().next().value!);
    this.searches.set(key, { at: Date.now(), page: result });
    return result;
  }
  async resolve(id: string, q?: number): Promise<PlaybackInfo> {
    const info = await this.ytdlp.info(id);
    const s = selectFormats(info, q);
    return {
      provider: this.id,
      id,
      title: info.title,
      channelTitle: info.channel ?? info.uploader,
      duration: info.duration ?? 0,
      width: s.video.width!,
      height: s.video.height!,
      quality: s.quality,
      qualities: s.qualities,
      videoUrl: `/api/p/youtube/media/${id}/video?q=${s.quality}`,
      audioUrl: `/api/p/youtube/media/${id}/audio`,
      videoCodec: s.video.vcodec!,
      audioMime: "audio/mp4",
      thumbnail: info.thumbnail,
    };
  }
  async segments(id: string) {
    if (!/^[\w-]{11}$/.test(id)) throw new AppError("bad_request", "Invalid video id");
    return this.sponsorBlock.segments(id);
  }
  async upstream(id: string, kind: "video" | "audio", q?: number) {
    const s = selectFormats(await this.ytdlp.info(id), q);
    const f = s[kind];
    return {
      url: f.url,
      headers: f.http_headers ?? {},
      contentLength: f.filesize,
    };
  }
  invalidate(id: string) {
    this.ytdlp.invalidate(id);
  }
  clear() {
    this.feedCache = undefined;
    this.searches.clear();
  }
}
export function registerYouTubeRoutes(
  app: FastifyInstance,
  config: Config,
  auth: GoogleAuth,
  onDisconnect = () => {},
) {
  app.get("/api/youtube/oauth/start", async (_req, reply) => {
    const state = randomBytes(16).toString("base64url");
    const url = auth.buildAuthUrl(state);
    reply.setCookie(
      "td_oauth_state",
      sign(`${Date.now()}:${state}`, config.secret),
      {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: config.secureCookies,
        maxAge: 600,
      },
    );
    return reply.redirect(url);
  });
  app.get<{ Querystring: { state?: string; code?: string } }>(
    "/api/youtube/oauth/callback",
    async (req, reply) => {
      reply.clearCookie("td_oauth_state", { path: "/" });
      try {
        const raw = verify(req.cookies.td_oauth_state ?? "", config.secret);
        const [stamp, state] = raw?.split(":") ?? [];
        if (
          !verifySessionValue(req.cookies[SESSION_COOKIE], config.secret) ||
          !state ||
          !req.query.state ||
          !safeEqual(state, req.query.state) ||
          Date.now() - Number(stamp) > 600000 ||
          Number(stamp) > Date.now() ||
          !req.query.code
        )
          throw new Error("Invalid state");
        await auth.exchangeCode(req.query.code);
        onDisconnect();
        return reply.redirect("/#/settings?yt=connected");
      } catch {
        return reply.redirect("/#/settings?yt=error");
      }
    },
  );
  app.post("/api/youtube/disconnect", async (_req, reply) => {
    await auth.disconnect();
    onDisconnect();
    return reply.code(204).send();
  });
}
