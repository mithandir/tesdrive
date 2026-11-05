# tes-drive

Self-hosted passenger video playback for the Tesla browser. Video is drawn to canvas and a native audio element supplies sound and the playback clock. WebCodecs decodes H.264 when supported; an ffmpeg → MPEG1 WebSocket → JSMpeg engine provides the fallback. No video element is used.

**Passengers only. The driver must not watch video while driving.**

## Requirements

Docker and Compose, an existing Traefik installation with TLS and an external Docker network, and a hostname pointing to that installation. Local development needs Node.js 22+, ffmpeg, and yt-dlp for real YouTube playback. Tests use a fake yt-dlp executable.

## Google Cloud setup

1. Create a Google Cloud project and enable **YouTube Data API v3**.
2. Configure the OAuth consent screen as External / Testing; add your Google account as a test user.
3. Under Credentials, create an OAuth client of type **Web application**.
4. Add the exact authorized redirect URI `https://<host>/api/youtube/oauth/callback`.
5. Put the client ID and secret in `.env`. The application requests only `youtube.readonly` access.

Testing-mode OAuth grants may require periodic reconnection. Google login provides subscriptions and browsing; yt-dlp resolves the media separately and may also need cookies.

## Jellyfin

Jellyfin servers **10.9 or newer** are supported. In Settings, enter the server URL,
username and password, then select Connect. The URL must be reachable from the
tes-drive container: for example, `http://jellyfin:8096` on a shared Docker network.
A LAN-only server is fine: media, images and subtitles are proxied through tes-drive,
and the browser never receives the Jellyfin token or upstream URLs.

Browse Home, Libraries, folders and search. H.264 media can decode in the car;
unsupported codecs or containers use MPEG1 server transcoding, which costs CPU.
Audio is transcoded to MP3 and supports track selection. Subtitles are text-only
(WebVTT); image-based PGS subtitles are excluded. Playback progress syncs back to
Jellyfin, and its resume position is available when reopening a video.
Disconnect removes the encrypted credentials and attempts Jellyfin logout.

## SponsorBlock

YouTube videos skip community-marked segments automatically ([SponsorBlock](https://sponsor.ajay.app)) and show
a short "Skipped …" notice; skipped parts are marked on the seek bar. Choose categories under Settings → SponsorBlock
(default: sponsor, self-promotion, subscribe reminders). The server looks segments up with a 4-character hash prefix
of the video ID, so SponsorBlock never learns the exact video. Seeking back into a skipped segment plays it.

## Configuration

Copy `.env.example` to `.env`, set the public hostname, choose a PIN/password, and generate an independent secret with `openssl rand -hex 32`.

| Variable | Default / purpose |
|---|---|
| PUBLIC_URL | Required public origin; controls OAuth callback and Secure cookies |
| APP_PIN | Required unlock PIN/password |
| APP_SECRET | Required, at least 32 characters; signs sessions and encrypts tokens |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Google OAuth web client credentials |
| PORT | 8080 |
| DATA_DIR | `/data`; encrypted refresh-token store |
| YTDLP_COOKIES | Optional path to Netscape cookies.txt |
| SPONSORBLOCK_URL | SponsorBlock API base, default `https://sponsor.ajay.app`; set empty to disable |
| MAX_TRANSCODES | 1 simultaneous fallback session |
| DEV_FIXTURES | `1` enables the test-only fixture provider; disabled otherwise |
| TES_DRIVE_HOST | Host used by the Traefik router |
| TRAEFIK_NETWORK | `traefik`, existing external Docker network |
| TRAEFIK_ENTRYPOINT | `websecure` |
| TRAEFIK_CERTRESOLVER | `letsencrypt` |

Development overrides: `PUBLIC_DIR`, `FIXTURES_DIR`, `YTDLP_BIN`, `FFMPEG_BIN`. The production image runs as uid 1000. Keep `.env`, cookies and data private; changing APP_SECRET invalidates sessions and makes existing stored tokens unreadable.

## Deploy behind Traefik

```sh
cp .env.example .env
# Edit .env first
mkdir -p data
sudo chown 1000:1000 data
docker compose up -d --build
docker compose logs -f tes-drive
```

Compose publishes no direct host port. Traefik routes HTTP and WebSocket traffic to port 8080 and terminates TLS. Keep direct access restricted to trusted proxies because login rate limiting trusts forwarded client IP headers. The container health check calls `/api/health`. A user-owned yt-dlp copy attempts an update at startup; update failure is nonfatal.

Open the app, enter the PIN, then connect YouTube in Settings. You can connect from a phone or desktop if Google rejects the car browser: tokens belong to the server, so the car uses the same connection. Refresh tokens are encrypted using AES-256-GCM with an HKDF-derived key. Logout clears the browser session; Disconnect removes the YouTube grant from the server and attempts revocation.

## Troubleshooting

- Open `/probe/` in the car for its decoding and browser capability report.
- If playback fails, use Settings to try the other engine. MPEG1 defaults to lower resolution and does not support playback speed changes.
- `busy` means another fallback transcode is active; stop it before starting another or increase MAX_TRANSCODES if CPU capacity allows.
- A yt-dlp bot/sign-in error may require a cookies.txt export from your own signed-in browser. Mount it read-only as shown in Compose and set `YTDLP_COOKIES=/data/cookies.txt`. Treat this file as a credential.
- `not_connected` means the selected provider must be connected again. Live/upcoming videos are unsupported.

## Development and tests

```sh
brew install yt-dlp deno ffmpeg   # macOS; needed for real YouTube playback
bash scripts/make-fixtures.sh
cd server
npm ci
export PUBLIC_URL=http://localhost:8080 APP_PIN=1234
export APP_SECRET=development-only-secret-at-least-32-chars
export DATA_DIR=/tmp/tes-drive-dev DEV_FIXTURES=1
npm run dev
```

`cd server && npm run build && npm test` runs TypeScript compilation and server unit/integration tests. Integration tests need permission to bind localhost. ffmpeg tests skip only if ffmpeg is unavailable; fixture generation requires ffmpeg. `cd e2e && npm install && npx playwright install chromium && npm test` runs the separately maintained browser suite. Fixtures are not included in the production image. Build production with `docker build -t tes-drive:test .`. Podman users must build with `podman build --format docker -t tes-drive:latest .` to preserve the Dockerfile HEALTHCHECK; then start Compose without rebuilding the image.

## Scope

YouTube and Jellyfin are supported. Netflix and Disney+ are unsupported because of DRM. Live streams, YouTube captions, playlist management and multiple users are outside v1.
