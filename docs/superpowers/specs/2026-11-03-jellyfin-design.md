# tes-drive — Jellyfin Integration Design Spec

Date: 2026-11-03
Status: Approved
Extends: `2026-11-03-tes-drive-design.md` (all of its rules still apply: never `<video>`,
canvas + `<audio>`, single-user PIN auth, provider contract).

## Goal

Add Jellyfin as the second provider: in-app login, browse (home / libraries / folders /
search), playback of library videos in both engines, audio-track choice, text subtitles,
and progress sync back to Jellyfin. YouTube behaviour must not change.

Target: Jellyfin server ≥ 10.9 (uses the 10.9+ API paths: `/UserViews`, `/UserItems/Resume`,
`/Items?userId=…`, `/Items/Latest`, `/Videos/{id}/{msid}/Subtitles/{idx}/Stream.vtt`).

## Contract changes (all additive)

### Server DTOs (`server/src/providers/types.ts`)

```ts
export interface MediaItem {
  // existing fields …
  kind?: 'video' | 'folder';   // default 'video'; folder → open with channel(id)
  progress?: number;           // 0..1 already watched (provider-side)
}
export interface Page<T> { items: T[]; nextPageToken?: string; title?: string; } // title: folder name

export interface AudioTrack { index: number; label: string; language?: string; default?: boolean; }
export interface SubtitleTrack { index: number; label: string; language?: string; default?: boolean; forced?: boolean; url: string; }

export interface PlaybackInfo {
  // existing fields …
  audioSeek?: 'range' | 'restart';  // default 'range'. 'restart': audioUrl accepts &start=<sec>;
                                    // the stream's t=0 equals <start> in media time.
  audioTracks?: AudioTrack[];
  audioTrack?: number;              // selected AudioTrack.index (baked into audioUrl)
  subtitles?: SubtitleTrack[];      // url is same-origin WebVTT
  resumePosition?: number;          // seconds, provider-side resume point
  engineHint?: 'mpeg1';             // client must use mpeg1 in 'auto' (container/codec not demuxable)
}

export interface ProviderStatus {
  // existing fields …
  account?: string;                 // e.g. "marius @ Home Jellyfin"
  loginForm?: boolean;              // true → client shows URL/username/password form when not connected
}

export interface Provider {
  // existing members …
  resolve(id: string, quality?: number, audioTrack?: number): Promise<PlaybackInfo>;
  audioMode?: 'proxy' | 'transcode';   // default 'proxy'; 'transcode' → /media/:id/audio served by ffmpeg
  image?(id: string, type: 'Primary' | 'Backdrop' | 'Thumb', width: number): Promise<Upstream>;
  subtitle?(id: string, index: number): Promise<Upstream>;
  reportProgress?(id: string, ev: { event: 'start' | 'progress' | 'pause' | 'stop'; position: number }): Promise<void>;
}
type Upstream = { url: string; headers: Record<string, string>; contentLength?: number };
```

### HTTP API additions

| Method | Path | Behaviour |
|---|---|---|
| GET | `/api/p/:provider/resolve/:id?q=&audio=<index>` | `audio` optional int ≥ 0 → selected audio track |
| GET | `/api/p/:provider/media/:id/audio?track=<i>&start=<sec>` | provider `audioMode==='transcode'`: ffmpeg MP3 stream (see below); else existing range proxy (params ignored) |
| GET | `/api/p/:provider/image/:id?type=Primary\|Backdrop\|Thumb&w=<64..1920>` | image proxy, `Cache-Control: private, max-age=86400`; 404 `not_found` if provider has no `image` |
| GET | `/api/p/:provider/subtitles/:id/:index` | `text/vtt; charset=utf-8` proxy; 404 if provider has no `subtitle` |
| POST | `/api/p/:provider/progress` body `{id: string, position: number ≥ 0, event: 'start'\|'progress'\|'pause'\|'stop'}` | 204; no-op when provider lacks `reportProgress`; upstream failures are logged, still 204 |
| POST | `/api/jellyfin/login` body `{url, username, password}` | 204 on success; 400 `bad_request` invalid URL; 401-style failure → `{code:'unauthorized'}` must NOT trigger the app-level PIN logout: use status **422** code `bad_request` with message "Jellyfin login failed: …"; network failure → 502 `upstream_error` |
| POST | `/api/jellyfin/disconnect` | 204, deletes stored credentials (best-effort `POST /Sessions/Logout`) |

All new routes are behind the existing session auth hook. Error code `not_connected` for
Jellyfin uses the same semantics as YouTube (client shows a connect banner).

### Client Engine interface change

Engines are constructed with `{ canvas, clock }` instead of `{ canvas, audio }`, where
`clock` is an `AudioClock` (see Client). Engine public interface otherwise unchanged.

## Server: Jellyfin provider (`server/src/providers/jellyfin/`)

Files: `client.ts` (HTTP + auth header), `mapping.ts` (pure item/stream mapping),
`index.ts` (`JellyfinProvider` + `registerJellyfinRoutes`).

### Auth & storage

- Header for every request:
  `Authorization: MediaBrowser Client="tes-drive", Device="Tesla", DeviceId="<deviceId>", Version="1.0.0"[, Token="<token>"]`.
- `deviceId`: random UUID generated once, stored with the credentials.
- Login: normalise URL (must be `http:`/`https:`, strip trailing `/`), `POST {url}/Users/AuthenticateByName`
  `{"Username": u, "Pw": p}` → store `{url, userId: User.Id, token: AccessToken, deviceId, userName: User.Name, serverName}`
  (serverName from `GET {url}/System/Info/Public` `.ServerName`, optional) under TokenStore key `jellyfin`.
  Password is never stored or logged. 10 s timeout.
- Any Jellyfin `401` on a later call → delete credentials, throw `not_connected`.
- `status()`: `{id:'jellyfin', name:'Jellyfin', connected, loginForm: true, account: "<userName> @ <serverName|host>"}`.

### Browse

Common query fields: `fields=PrimaryImageAspectRatio,UserData,RunTimeTicks,ProductionYear,PremiereDate,DateCreated,SeriesName,ParentIndexNumber,IndexNumber,ImageTags,BackdropImageTags,SeriesId,ChildCount`
(Jellyfin ignores unknown ones); always `userId=<userId>`, `enableImages=true`.

- `feed()`: parallel `GET /UserItems/Resume?userId&limit=12&mediaTypes=Video`,
  `GET /Shows/NextUp?userId&limit=12`, `GET /Items/Latest?userId&limit=24&includeItemTypes=Movie,Episode,Video`
  (Latest returns a bare array; others `{Items}`). Concatenate, sort newest-first (see below), dedupe by Id.
  No paging. A failing sub-request is skipped (logged) unless all fail.
- `subscriptions()`: `GET /UserViews?userId` → Channels for `CollectionType` ∈
  {movies, tvshows, homevideos, musicvideos, boxsets, mixed, undefined/null}; thumbnail = image route Primary.
- `channel(id, pageToken)`: `GET /Items?userId&parentId=id&sortBy=DateLastContentAdded,DateCreated,SortName&sortOrder=Descending&startIndex=<offset>&limit=60&fields=…`
  plus (first page only) `GET /Items/{id}?userId` for `Page.title`. `nextPageToken` = next offset
  when `startIndex+items < TotalRecordCount`.
- `search(q, pageToken)`: `GET /Items?userId&searchTerm=q&recursive=true&includeItemTypes=Movie,Series,Episode,Video,MusicVideo&limit=40&startIndex=…`.
- **Newest first, every view:** each result list (feed, libraries, every channel page, every search page) is sorted
  by added date, descending: `DateLastMediaAdded` when valid, else for folders (`IsFolder`) the `DateCreated` of
  their newest video (`GET /Items?parentId=<folder>&recursive=true&includeItemTypes=Movie,Episode,Video,MusicVideo&sortBy=DateCreated&sortOrder=Descending&limit=1`),
  else `DateCreated`. Jellyfin reports `0001-01-01` for untracked folders (libraries, seasons) and ignores `sortBy`
  with `searchTerm`, so the local sort is authoritative; ordering is per page (search pages stay relevance-paged).

### Mapping (`mapping.ts`, pure, unit-tested)

`toMediaItem(item)` returns `null` for items that are neither folders nor videos:
- folder iff `IsFolder === true` (Series, Season, BoxSet, Folder, CollectionFolder) → `kind:'folder'`.
- video iff `MediaType === 'Video'` → `kind:'video'`.
- title: Episode → `S{ParentIndexNumber}E{IndexNumber} · {Name}` (omit missing parts); else `Name`.
- channelTitle: Episode → `SeriesName`; Season → `SeriesName`; Movie → `String(ProductionYear)`; Series → year; folders with `ChildCount` → `"{ChildCount} items"`.
- channelId: Episode/Season → `SeriesId` (tap channel name opens the series).
- duration: `RunTimeTicks / 1e7` (rounded); publishedAt: `PremiereDate ?? DateCreated`.
- progress: `UserData.PlayedPercentage/100`, or `UserData.Played ? 1 : undefined`.
- thumbnail (16:9 friendly): Episode/Video → own `Primary` if `ImageTags.Primary`;
  Movie/Series/BoxSet → `Backdrop` if `BackdropImageTags.length`, else `Thumb` if `ImageTags.Thumb`, else `Primary`;
  Season → `Primary` (portrait is acceptable). URL: `/api/p/jellyfin/image/{Id}?type=<T>&w=640`.

`codecString(videoStream)`:
- `h264` → `avc1.` + profile byte (`High`→`64`, `Main`→`4d`, `Baseline`/`Constrained Baseline`→`42`, other→`64`)
  + `00` + level as 2-digit hex (`Level` 41 → `29`; missing → `28`).
- `hevc` → `hvc1.1.6.L{Level||120}.90`; `vp9` → `vp09.00.40.08`; `av1` → `av01.0.08M.08`;
  anything else → the raw codec name (isConfigSupported will reject → mpeg1).

`engineHint`: `'mpeg1'` when MediaSource `Container` (comma list, take any) has none of
{`mp4`, `m4v`, `mov`, `mkv`, `matroska`, `webm`, `ts`, `mpegts`} or video codec ∉ {h264, hevc, vp9, av1}.

### Resolve & streams

- `resolve(id, q, audioTrack)`: `GET /Items/{id}?userId` (gives Name, SeriesName, UserData, RunTimeTicks,
  MediaSources with MediaStreams). If `MediaSources` absent, `GET /Items/{id}/PlaybackInfo?userId`. Use `MediaSources[0]`.
  - No video stream → `unsupported`. Item not a video → `unsupported`.
  - width/height from the video stream; `quality = height`, `qualities = [height]`.
  - `videoUrl = /api/p/jellyfin/media/{id}/video`, `audioMime = 'audio/mpeg'`, `audioSeek = 'restart'`.
  - audioTracks = streams `Type==='Audio'` → `{index: Index, label: DisplayTitle ?? Language ?? "Track n", language: Language, default: IsDefault}`.
    Selected = requested `audioTrack` if it matches an audio `Index`, else `IsDefault`, else first. No audio → `unsupported`.
  - `audioUrl = /api/p/jellyfin/media/{id}/audio?track={selected}`.
  - subtitles = streams `Type==='Subtitle' && IsTextSubtitleStream` → `url: /api/p/jellyfin/subtitles/{id}/{Index}`.
  - `resumePosition = UserData.PlaybackPositionTicks / 1e7` when > 0.
  - Cache the item response per id for 60 s (re-used by `upstream`, `subtitle`).
- `upstream(id, 'video')`: `{url: {base}/Videos/{id}/stream?static=true&mediaSourceId={msid}, headers: {Authorization}, contentLength: MediaSource.Size}`.
  `upstream(id, 'audio')` returns the same (the audio transcoder reads the container).
- `image(id, type, w)`: `{base}/Items/{id}/Images/{type}?maxWidth={w}&quality=80`.
- `subtitle(id, index)`: `{base}/Videos/{id}/{msid}/Subtitles/{index}/0/Stream.vtt`.
- `reportProgress(id, {event, position})`: ticks = `round(position*1e7)`; body
  `{ItemId: id, MediaSourceId: msid, PositionTicks, IsPaused: event==='pause', PlayMethod: 'DirectStream', CanSeek: true}`
  to `start` → `POST /Sessions/Playing`, `progress`/`pause` → `POST /Sessions/Playing/Progress`,
  `stop` → `POST /Sessions/Playing/Stopped`.
- `audioMode = 'transcode'`; `invalidate(id)` drops the item cache.

## Server: audio transcoder (`server/src/transcode/audio.ts`)

- `buildAudioArgs({input, headers, start, track})` (pure, unit-tested):
  `-hide_banner -loglevel error -ss <start> [-headers …] -i <input> -map 0:<track> -vn -sn -dn -ac 2 -c:a libmp3lame -b:a 160k -f mp3 pipe:1`
  (`file:` inputs → local path, no headers, exactly like `buildFfmpegArgs`).
  No `-readrate`: let the browser buffer ahead (bounded by TCP backpressure).
- Route behaviour (in `providers/routes.ts` media handler when `audioMode==='transcode'`):
  validate `track` (int ≥ 0, required) and `start` (float ≥ 0, default 0, ≤ 86400) → `bad_request`;
  `200`, `Content-Type: audio/mpeg`, `Cache-Control: no-store`, no `Content-Length`, no range support
  (ignore any `Range` header; respond 200 full stream). Pipe ffmpeg stdout; on client close → SIGKILL.
  ffmpeg failing before any byte → `upstream_error` JSON; stderr never sent to the client (it may contain URLs).
  Separate counter, max 3 concurrent audio transcodes (oldest is killed when exceeded — a seek opens a new one
  before the browser closes the old). Expose `activeAudioTranscodes()` for tests.
- The MPEG1 video transcoder works unchanged for Jellyfin (it uses `upstream(id,'video')`).

## Fixture provider extension (tests only)

`scripts/make-fixtures.sh` additionally writes:
- `demo-multi.mkv`: 12 s, testsrc2 640x360 H.264 + **two** AAC audio tracks
  (track A 440 Hz `language=eng title="English"`, track B 880 Hz `language=ger title="Deutsch"`),
  stream order: 0 video, 1 audio eng, 2 audio ger.
- `demo.vtt`: three cues (`00:00.500 → 00:03.000 "Hello subtitle"`, `00:03.500 → 00:06.000 "Second line"`, `00:06.500 → 00:11.000 "Third line"`).

`FixtureProvider` gains:
- feed items: existing `demo`, plus `{id:'multi', title:'Multi-track MKV', duration:12}` and a folder
  `{id:'fx-folder', title:'Fixture folder', kind:'folder'}`; `channel('fx-folder')` → `{title:'Fixture folder', items:[multi]}`.
- `resolve('multi', q, audio)`: `audioSeek:'restart'`, `audioTracks` `[{index:1,label:'English',language:'eng',default:true},{index:2,label:'Deutsch',language:'ger'}]`,
  `audioUrl:/api/p/fixture/media/multi/audio?track=<sel>`, `audioMime:'audio/mpeg'`,
  `subtitles:[{index:3,label:'English',language:'eng',url:'/api/p/fixture/subtitles/multi/3'}]`, `resumePosition: undefined`,
  `videoUrl:/api/p/fixture/media/multi/video`, `videoCodec:'avc1.4d401e'`, `duration:12`.
- `audioMode` must be per item for the fixture: make `audioMode` optionally a function
  `audioMode?: 'proxy' | 'transcode' | ((id: string) => 'proxy' | 'transcode')`; fixture returns `'transcode'` for `multi`.
- `subtitle('multi', 3)` → `file://…/demo.vtt`; `image` not implemented (cards have no thumbnail).
- `reportProgress` records calls in memory; `GET /api/p/fixture/debug/progress` (only registered when `DEV_FIXTURES=1`) returns them, for e2e.

## Client

### Routing & provider switch

- Browse routes become provider-scoped: `#/:provider/feed`, `#/:provider/subs`, `#/:provider/channel/:id`,
  `#/:provider/search?q=`. Unscoped `#/feed`, `#/subs`, `#/channel/:id`, `#/search` still parse and are
  redirected to the current provider. `history`, `settings`, `watch/:provider/:id` unchanged.
  `parseHash` returns `params.provider` for scoped routes (unit-tested; keep existing tests passing or update them).
- Current provider = `settings.provider` (new storage field, default `null`) if that provider is connected,
  else existing `pickProvider` logic (YouTube connected → youtube, else first connected, else youtube).
- Top bar: segmented provider switch showing every provider that is `connected` (plus the current one);
  hidden when only one. Switching saves `settings.provider` and navigates to `#/<p>/feed`.
- Tab labels per provider: youtube/fixture → Feed, Subscriptions; jellyfin → Home, Libraries.
- Not-connected banner text uses the provider name ("Jellyfin is not connected").

### Cards & views

- `kind:'folder'` cards: folder badge, no duration; tap → `#/<p>/channel/<id>`.
- `progress` → thin progress bar on the card (reuse the history card style).
- Libraries view (`subs`) for Jellyfin reuses channel tiles.
- Channel view shows `page.title` as heading when present.

### Settings

- For each provider with `loginForm: true`: when not connected, a form with Server URL
  (placeholder `http://jellyfin.local:8096`), Username, Password, big "Connect" button → `POST /api/jellyfin/login`;
  show the error message on failure (422/502). When connected: show `account`, "Disconnect" button.
- `api.js` additions: `resolve(p, id, q, audio)`, `progress(p, body)`, `jellyfinLogin(body)`, `disconnectJellyfin()`.

### AudioClock (`public/js/player/audio-clock.js`)

Wraps the single `<audio>` element and hides the seek model:

```js
export function withStart(url, t) // pure: appends start=<t rounded to 2 decimals> with ? or &
export class AudioClock extends EventTarget {
  constructor(audio)
  get audio()                 // the element (for event binding)
  load(info, startAt)         // range: src=audioUrl, currentTime=startAt
                              // restart: base=startAt, src=withStart(audioUrl, startAt)
  get time()                  // range: audio.currentTime; restart: base + audio.currentTime
  seek(t)                     // range: currentTime=t; restart: base=t, src=withStart(url,t) (keeps paused state:
                              // if it was playing, call play() after setting src)
  play(); pause(); get paused(); set playbackRate(r); get ended()
  reset()                     // pause, remove src, load()
}
```
Both engines replace direct `audio.currentTime` reads/writes with `clock.time` / `clock.seek()`.
MPEG1 engine: when it pauses audio and restarts video at t, it uses `clock.seek(t)` then plays on first decoded frame.
`Player` creates one `AudioClock` per `<audio>` and passes it to engines.

### Subtitles (`public/js/player/subtitles.js`)

- `parseVtt(text)` pure → `[{start, end, text}]` (handles `hh:mm:ss.mmm` and `mm:ss.mmm`, cue ids, multi-line
  text, strips `<…>` tags, ignores NOTE/STYLE blocks). Unit-tested.
- `SubtitleOverlay(container, player)`: positioned div above the canvas (bottom-centered, large 34px text with
  dark backdrop, above the controls bar when controls visible). rAF updates using `player.currentTime`.
  `setTrack(track|null)` fetches `track.url` (same-origin, credentials) and parses.
- Default selection: if `settings.subtitleLang` matches a track's language → that track, else a `forced`
  track if any, else Off. Choosing a track saves `settings.subtitleLang` (Off saves `null`).

### Player controls

- "Audio" select when `info.audioTracks.length > 1`: changing → `api.resolve(provider, id, q, index)` and
  `player.open(newInfo, {startAt: player.currentTime})`, keep playing state.
- "CC" select when `info.subtitles?.length`: Off + tracks.
- Engine detection: `chooseEngine` gets `engineHint`; in `auto`, `engineHint==='mpeg1'` → `mpeg1`.
- Speed select stays webcodecs-only.

### Watch view

- Start position: `info.resumePosition` if > 10 and < duration − 30, else local history logic.
- Progress reporting: `api.progress(provider, {id, position, event})` — `start` on first play, `progress` every
  10 s while playing, `pause` on pause, `stop` on leaving/ended. Fire-and-forget (errors ignored).
- Error texts: `not_connected` → "<Provider name> is not connected".

## Testing

- Server unit: mapping (folder/video/episode titles, thumbnails, progress, codecString, engineHint), Jellyfin
  client with a local fake Jellyfin HTTP server (auth header format, login success/failure/422, 401 →
  not_connected and credentials deleted, feed merge/dedupe, channel paging + title, resolve track selection,
  subtitle filtering, progress endpoint mapping), `buildAudioArgs`, audio transcode route with fixture
  (`multi`, track 2, start 5 → 200 `audio/mpeg`, bytes start with `ID3` or MPEG frame sync `0xFFE`), process
  killed on client abort, image/subtitle routes, progress route 204 + recorded call, `resolve?audio=` validation.
- Client unit (`node --test e2e/unit`): `parseHash` scoped routes, `withStart`, `parseVtt`,
  `chooseEngine` with `engineHint`, subtitle default selection function.
- E2E (Playwright, fixtures): for both engines on `#/watch/fixture/multi`: play → clock advances and canvas
  non-black; seek forward (+10 s button from ~1 s → time ≥ 10 within tolerance) works in restart mode; switch
  audio track to "Deutsch" → playback continues at roughly the same position; enable CC → overlay shows
  "Hello subtitle" in the first 3 s (seek to 1 s); progress debug endpoint shows `start` and `stop` after
  navigating back. Folder: feed → tap "Fixture folder" → heading "Fixture folder" and "Multi-track MKV" card.
  Provider switch hidden with only fixture+youtube-not-connected.
- Live (verification track): real Jellyfin in Podman with the fixture media as a library, scripted setup via
  the Startup API, tes-drive login through the UI/API, browse, resolve, play `multi` in both engines.
