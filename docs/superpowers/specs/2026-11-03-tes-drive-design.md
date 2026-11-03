# tes-drive — Design Spec

Date: 2026-11-03
Status: Approved (brainstorming)

## Goal

A self-hosted web app, run in one Docker container behind Traefik (TLS), that plays
online video in the Tesla Model 3 (2022) browser while the car is in Drive — for
passengers. First platform: YouTube with Google login (subscriptions). Architecture
must allow adding Jellyfin next. Netflix / Disney+ are **out of scope** (Widevine DRM
renders only inside `<video>`, which Tesla pauses, and DRM frames cannot be drawn to
canvas; circumventing DRM is not an option).

## Background: how the Drive restriction is bypassed

The Tesla browser (QtWebEngine/Chromium) pauses every `<video>` element in Drive but
keeps `<audio>` playing. Therefore:

- **Never use `<video>`.** Video frames are drawn to a `<canvas>`.
- **Audio plays through a native `<audio>` element**, which is also the master clock
  for A/V sync.

Two reference implementations exist and we support both, chosen at runtime:

| Engine | Reference | How | When |
|---|---|---|---|
| `webcodecs` | KamilDzierbicki/carplayer | mediabunny demuxes the proxied MP4 and decodes via WebCodecs; `CanvasSink` frames drawn to canvas | `VideoDecoder` exists and `isConfigSupported` for the H.264 codec string |
| `mpeg1` | madpowah/tesla-video-drive | Server ffmpeg transcodes to MPEG1-TS, streamed over WebSocket, decoded by JSMpeg (WebGL) to canvas | Fallback |

## Non-goals (v1)

Live streams (HLS), playlists management, Shorts filtering, multi-user, captions,
Jellyfin implementation (only the provider interface), any DRM platform.

## Architecture

```
Tesla browser ──HTTPS/WSS──> Traefik ──HTTP/WS──> tes-drive container (:8080)
                                                   ├─ Fastify (TypeScript, Node 22)
                                                   ├─ yt-dlp (stream resolution)
                                                   ├─ ffmpeg (mpeg1 fallback engine)
                                                   └─ /data volume (secrets, tokens)
```

### Repository layout

```
server/                     TypeScript backend (owner: server implementer)
  package.json, tsconfig.json, vitest.config.ts
  src/
    index.ts                bootstrap, static files, route registration
    config.ts               env parsing/validation
    store.ts                encrypted JSON store in DATA_DIR
    auth/                   PIN login, session cookie, rate limit, auth hook
    providers/types.ts      Provider interface + shared DTOs
    providers/registry.ts   provider lookup
    providers/youtube/      oauth.ts, api.ts, ytdlp.ts, formats.ts, index.ts
    providers/fixture/      test-only provider (DEV_FIXTURES=1)
    proxy/stream.ts         range-capable upstream media proxy
    transcode/mpeg1.ts      ffmpeg MPEG1 WebSocket session
  test/                     vitest unit/integration tests
public/                     Static frontend, no build step (owner: client implementer)
  index.html
  probe/index.html
  css/app.css
  js/                       ES modules (see Client)
  (vendor libs served by the server from server/node_modules:
   /vendor/mediabunny.mjs  <- mediabunny/dist/bundles/mediabunny.min.mjs
   /vendor/jsmpeg.min.js   <- @cycjimmy/jsmpeg-player/dist/jsmpeg-player.umd.min.js, global JSMpeg)
e2e/                        Playwright smoke tests
scripts/make-fixtures.sh    generates test media with ffmpeg
Dockerfile, docker-compose.yml, .env.example, .dockerignore, README.md
```

## Configuration (env)

| Var | Required | Meaning |
|---|---|---|
| `PUBLIC_URL` | yes | e.g. `https://tesla.example.com` (OAuth redirect base) |
| `APP_PIN` | yes | PIN/password to unlock the app |
| `APP_SECRET` | yes | ≥32 chars; HMAC for cookies, key for token encryption |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | for YouTube login | Google Cloud OAuth web client |
| `PORT` | no, 8080 | |
| `DATA_DIR` | no, `/data` | |
| `YTDLP_COOKIES` | no | path to optional cookies.txt for yt-dlp |
| `MAX_TRANSCODES` | no, 1 | concurrent ffmpeg sessions |
| `DEV_FIXTURES` | no | `1` enables the `fixture` provider (tests only) |

## Server

### Auth (single user)

- `POST /api/auth/login {pin}` → 204, sets `td_session` cookie: HMAC-signed, httpOnly,
  `Secure` when `PUBLIC_URL` is https, `SameSite=Lax`, 90-day expiry. Wrong PIN → 401.
  Rate limit: 5 attempts / minute / client IP (honour `X-Forwarded-For`; Fastify
  `trustProxy: true`). PIN compare is constant-time.
- `POST /api/auth/logout` → 204, clears cookie.
- `GET /api/auth/status` → `{authenticated: boolean}` (public).
- `GET /api/health` → `{ok: true}` (public; used by Docker HEALTHCHECK).
- All other `/api/*` routes and the WebSocket upgrade require a valid session → 401.
  Static files are public (the client shows the PIN screen).

### Provider interface (`providers/types.ts`)

```ts
export interface MediaItem {
  id: string; title: string; channelTitle?: string; channelId?: string;
  thumbnail?: string; duration?: number /*sec*/; publishedAt?: string /*ISO*/;
  live?: boolean;
}
export interface Channel { id: string; title: string; thumbnail?: string; }
export interface Page<T> { items: T[]; nextPageToken?: string; }

export interface PlaybackInfo {
  provider: string; id: string; title: string; channelTitle?: string;
  duration: number; width: number; height: number;
  quality: number;            // selected height
  qualities: number[];        // available heights, ascending
  videoUrl: string;           // same-origin, e.g. /api/p/youtube/media/<id>/video?q=720
  audioUrl: string;           // same-origin, e.g. /api/p/youtube/media/<id>/audio
  videoCodec: string;         // e.g. "avc1.4d401f"
  audioMime: string;          // e.g. "audio/mp4"
  thumbnail?: string;
}

export interface ProviderStatus { id: string; name: string; connected: boolean;
  connectUrl?: string; error?: string; }

export interface Provider {
  id: string; name: string;
  status(): Promise<ProviderStatus>;
  feed(pageToken?: string): Promise<Page<MediaItem>>;
  subscriptions(pageToken?: string): Promise<Page<Channel>>;
  channel(channelId: string, pageToken?: string): Promise<Page<MediaItem>>;
  search(q: string, pageToken?: string): Promise<Page<MediaItem>>;
  resolve(id: string, quality?: number): Promise<PlaybackInfo>;
  // Upstream URLs + headers for proxy/transcoder; never sent to the client.
  upstream(id: string, kind: 'video' | 'audio', quality?: number):
    Promise<{ url: string; headers: Record<string, string>; contentLength?: number }>;
}
```

### HTTP API (contract shared with client)

| Method | Path | Response |
|---|---|---|
| GET | `/api/providers` | `ProviderStatus[]` |
| GET | `/api/p/:provider/feed?pageToken=` | `Page<MediaItem>` |
| GET | `/api/p/:provider/subscriptions?pageToken=` | `Page<Channel>` |
| GET | `/api/p/:provider/channel/:channelId?pageToken=` | `Page<MediaItem>` |
| GET | `/api/p/:provider/search?q=&pageToken=` | `Page<MediaItem>` |
| GET | `/api/p/:provider/resolve/:id?q=720` | `PlaybackInfo` |
| GET | `/api/p/:provider/media/:id/video?q=720` | media bytes, Range → 206 |
| GET | `/api/p/:provider/media/:id/audio` | media bytes, Range → 206 |
| GET | `/api/youtube/oauth/start` | 302 → Google consent |
| GET | `/api/youtube/oauth/callback` | stores tokens, 302 → `/#/settings?yt=connected` (or `?yt=error`) |
| POST | `/api/youtube/disconnect` | 204, deletes tokens |
| WS | `/ws/mpeg1?provider=&id=&q=480&start=12.5` | binary MPEG-TS (mpeg1video, no audio) |

Errors: JSON `{error: string, code: string}` with codes `unauthorized`,
`not_connected` (YouTube not linked / refresh failed → client shows reconnect banner),
`not_found`, `unsupported` (e.g. live stream), `upstream_error`, `busy`
(transcode limit), `bad_request`.

### YouTube provider

- **OAuth** (plain `fetch`, no googleapis lib): scope
  `https://www.googleapis.com/auth/youtube.readonly`, `access_type=offline`,
  `prompt=consent`, redirect `${PUBLIC_URL}/api/youtube/oauth/callback`, `state` nonce
  in a short-lived signed cookie. Refresh token stored AES-256-GCM-encrypted
  (key = HKDF/sha256 of `APP_SECRET`) in `${DATA_DIR}/tokens.json`. Access token
  refreshed automatically when <60 s left. Refresh failure (`invalid_grant`) → delete
  tokens, `not_connected`.
- Because tokens are server-wide (single user), YouTube can be connected from any
  device (phone/desktop) if Google rejects the Tesla browser for sign-in.
- **Data API v3**:
  - `subscriptions`: `subscriptions.list?mine=true&part=snippet&maxResults=50`, sorted
    alphabetically.
  - `channel`: uploads playlist id = `"UU" + channelId.slice(2)`,
    `playlistItems.list`, then `videos.list?part=contentDetails,snippet,liveStreamingDetails`
    (batched ≤50) for duration and live flag.
  - `feed`: all subscriptions → latest 5 uploads each (parallel, concurrency 8) →
    merge, sort by `publishedAt` desc, exclude live/upcoming; cached 10 min in memory;
    `pageToken` is a numeric offset, page size 30.
  - `search`: `search.list?type=video&part=snippet&maxResults=25` + `videos.list`
    for durations. Cache 10 min per query.
- **yt-dlp** (`yt-dlp -J --no-playlist [--cookies $YTDLP_COOKIES] <url>`), cached
  per video id for 30 min (googlevideo URLs expire ~6 h, IP-bound to the server).
  Format selection (`formats.ts`, pure function, unit-tested):
  - video: `vcodec` starts with `avc1`, `acodec == none`, `ext == mp4`,
    `protocol` https, height ≤ requested (default 720); choose highest height, then
    highest tbr. If none ≤ requested, take lowest available avc1.
  - audio: `acodec` starts with `mp4a`, `vcodec == none`, `ext == m4a`, highest `abr`.
  - `qualities` = distinct avc1 heights among valid video formats.
  - live / `is_live` → `unsupported`.
  - videoCodec = format `vcodec` string.

### Media proxy (`proxy/stream.ts`)

- Forwards `Range` to upstream with provider headers. googlevideo throttles large
  open ranges, so each upstream request is capped at 8 MiB: for `bytes=a-` or ranges
  larger than the cap, request `a-(a+8MiB-1)` and reply `206` with the correct
  `Content-Range: bytes a-b/total`. No Range → treated as `bytes=0-`(capped, 206).
- Sets `Accept-Ranges: bytes`, `Content-Type` (video/mp4, audio/mp4),
  `Cache-Control: private, max-age=300`. Streams the body (no buffering in memory).
- Upstream 403/410 (expired URL) → invalidate yt-dlp cache entry, re-resolve once,
  retry. Aborts upstream when the client disconnects.

### MPEG1 transcoder (`transcode/mpeg1.ts`)

- On WS connect (session cookie validated on upgrade, else close 4401): get
  `upstream(id,'video',q)`, spawn:
  `ffmpeg -hide_banner -loglevel error -ss <start> -headers <hdrs> -i <url> -an
   -vf scale=-2:<min(q,720)> -r 30 -c:v mpeg1video -b:v <q<=480?1200k:2500k> -bf 0
   -f mpegts -readrate 1 pipe:1` (command built by a pure, unit-tested function).
- stdout chunks sent as binary WS frames; WS close → SIGKILL ffmpeg; ffmpeg exit →
  WS close 1000 (end) or 4500 (error). If `MAX_TRANSCODES` reached → close 4429 (`busy`).
- No audio in this stream: the client's `<audio>` element plays `audioUrl`.

### Fixture provider (tests only, `DEV_FIXTURES=1`)

Serves `fixture/demo` with local files produced by `scripts/make-fixtures.sh`
(ffmpeg `testsrc2` 10 s 640x360 H.264 video-only MP4 with `+faststart`, and a 10 s
sine-tone AAC `.m4a`). `feed/search/subscriptions/channel` return static data,
`upstream` returns `file:///<abs path>` URLs; the proxy serves `file:` URLs from disk with the same Range semantics, and the transcoder passes the local path to ffmpeg.

## Client (`public/`)

Plain ES modules, no framework, no build. Dark theme, large touch targets (≥56 px),
readable at arm's length on the 15" 1920x1200 landscape screen. Layout and feel
follow carplayer: top bar (tabs + settings + fullscreen), content grid of large
thumbnail cards, full-screen player view.

### Modules

```
js/main.js            boot: auth status → PIN screen or app; hash router
js/api.js             fetch wrapper (credentials, JSON errors → ApiError{code})
js/router.js          #/feed  #/subs  #/channel/:id  #/search?q=  #/history
                      #/settings  #/watch/:provider/:id
js/views/*.js         pin, feed, subs, channel, search, history, settings, watch
js/components/*.js    card grid, top bar, banner, player controls, progress bar
js/storage.js         localStorage: settings {engine:'auto'|'webcodecs'|'mpeg1',
                      quality:360|480|720|1080, volume, speed}, history (≤100 items,
                      MediaItem + provider + lastPosition + updatedAt)
js/player/player.js   owns <canvas> + <audio>, picks engine, exposes controls
js/player/detect.js   capability detection → 'webcodecs' | 'mpeg1'
js/player/engine-webcodecs.js
js/player/engine-mpeg1.js
```

### Engine interface (client)

```js
// Both engines implement:
class Engine extends EventTarget {
  constructor({ canvas, audio })
  async load(info /* PlaybackInfo */, { startAt = 0 })
  async play(); pause(); async seek(sec);
  get currentTime(); get duration(); get paused();
  setPlaybackRate(rate)  // mpeg1 engine: no-op, reports unsupported
  destroy()
  // events: 'state' (detail: 'loading'|'playing'|'paused'|'buffering'|'ended'|'error'),
  //         'error' (detail: message)
}
```

- **Clock**: `<audio>` (src = `info.audioUrl`) is the master clock in both engines.
  `play()` must be invoked from a user gesture (autoplay policy).
- **webcodecs**: mediabunny `Input({source: new UrlSource(info.videoUrl), formats: ALL_FORMATS})`,
  `getPrimaryVideoTrack()`, `CanvasSink(track, {poolSize: 2, fit: 'contain'})`,
  `canvases(startTime)` iterator. rAF loop draws the latest frame with
  `timestamp ≤ audio.currentTime`; if video lags audio by > 0.5 s or is ahead by > 1 s,
  restart the iterator at `audio.currentTime`. Seek: set `audio.currentTime`, restart
  iterator. Buffering: on the audio `waiting` event emit state `buffering` (back to `playing` on `playing`).
- **mpeg1**: on play/seek, pause audio, open `wss://…/ws/mpeg1?…&start=<t>` via
  `new JSMpeg.Player(url, {canvas, audio: false, disableGl: false, videoBufferSize: 1MB})`;
  when the first frame is decoded (`onVideoDecode` first call) start audio at `t`.
  Pause → destroy JSMpeg player (closes WS, kills ffmpeg) and pause audio; resume
  re-opens at `audio.currentTime`. Drift check every 5 s: if |jsmpeg time + t − audio| > 1.5 s, re-sync by reopening.
  WS closed unexpectedly → reconnect once at current time, else error state.
- **detect.js**: `webcodecs` iff `window.VideoDecoder` and
  `await VideoDecoder.isConfigSupported({codec: info.videoCodec, codedWidth, codedHeight})`
  reports supported; else `mpeg1`. Settings may force either.

### Player UI

Canvas fills the view (letterboxed). Controls overlay (auto-hide after 4 s, tap to
show): back, title, play/pause (large, center), −10 s / +10 s, progress bar with
scrubbing (large hit area), time, volume slider, quality select, speed select
(webcodecs only), engine badge, fullscreen. Resume prompt-free: starts at history
`lastPosition` if > 10 s and < duration − 30 s. History position saved every 5 s and
on pause/exit.

### Other views

- **PIN screen**: large numeric keypad + text input.
- **Feed / Subs / Channel / Search**: card grid (thumbnail, title, channel, duration,
  relative date), infinite scroll via "Load more" button (large). Search with big
  input and on-screen-keyboard friendly submit.
- **Settings**: YouTube connect/disconnect (shows status; link to
  `/api/youtube/oauth/start`), engine select (auto/webcodecs/mpeg1) with detected
  value, default quality, link to `/probe/`, logout.
- **Banner**: `not_connected` → "Connect YouTube" banner with link to settings.

### Probe page (`/probe/`)

Standalone page listing: UA, screen size/DPR, `VideoDecoder`/`AudioDecoder`/
`MediaSource`/`WebSocket`/WebGL/WebGL2 availability, `isConfigSupported` results for
avc1.42E01E / 4D401F / 640028 at 720p and 1080p, `MediaSource.isTypeSupported` for
`audio/mp4; codecs="mp4a.40.2"`, and the engine `auto` would pick.

## Docker / deployment

- Multi-stage `Dockerfile`: build stage compiles TS; runtime `node:22-bookworm-slim`
  + `ffmpeg` + `python3` + yt-dlp (standalone binary from GitHub releases, `yt-dlp -U`
  attempted at container start, failure non-fatal). Runs as non-root `node`, `/data`
  volume, `EXPOSE 8080`, `HEALTHCHECK` on `/api/health`.
- `docker-compose.yml`: service `tes-drive`, `env_file: .env`, volume `./data:/data`,
  external network `traefik` (name configurable), labels:
  `traefik.enable=true`, router rule ``Host(`${TES_DRIVE_HOST}`)``, entrypoint
  `websecure`, `tls.certresolver=${TRAEFIK_CERTRESOLVER}`, service port 8080.
  Traefik passes WebSocket upgrades natively; no extra middleware.
- README: Google Cloud OAuth client setup (enable YouTube Data API v3, OAuth consent
  screen in "Testing" with own account as test user, authorized redirect URI
  `${PUBLIC_URL}/api/youtube/oauth/callback`), env setup, deploy, passenger-use
  safety note.

## Error handling summary

- Expired upstream URL → re-resolve once (proxy & transcoder).
- Token refresh failure → `not_connected` → reconnect banner.
- yt-dlp failure → `upstream_error` with stderr's last line shown to the user
  (e.g. "Sign in to confirm you're not a bot" → hint about `YTDLP_COOKIES`).
- Live videos → `unsupported`, card shows "LIVE" badge and is not playable.
- Transcode limit → `busy` message.
- Client engine error → offer "Try other engine" button.

## Testing

- **Unit (vitest, server)**: format selection (fixture yt-dlp JSON), proxy range
  capping & `Content-Range`, auth (login, wrong PIN, rate limit, cookie tamper),
  OAuth URL building / token refresh / invalid_grant (mocked fetch), token store
  encryption round-trip, ffmpeg arg builder, feed merge/sort/paging.
- **Integration (vitest + fastify.inject)**: API routes with fixture provider,
  401 without session, Range requests on fixture media.
- **E2E (Playwright, Chromium)**: `DEV_FIXTURES=1` server; log in with PIN, open
  `#/watch/fixture/demo`, for each forced engine: press play, assert canvas has
  non-black pixels and `audio.currentTime` advances, assert no `<video>` element exists
  in the DOM; seek works.
- **Docker**: `docker build` succeeds; container becomes healthy;
  `/api/health` returns ok.

## Delivery workflow

- Plan: Claude Opus 5.5.
- Implement in parallel (shared checkout, disjoint directories, children do not commit):
  - GPT 6 Astra: `server/`, `scripts/`, Docker files, `.env.example`, README.
  - Claude Sonnet 5.5: `public/`, `e2e/`.
- Verify & test: GPT 6.1 Sol (build, unit, e2e, docker, review against this spec).
