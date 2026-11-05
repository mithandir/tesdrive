import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import staticFiles from "@fastify/static";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "./config.js";
import { AppError } from "./errors.js";
import { registerAuth } from "./auth/routes.js";
import { ProviderRegistry } from "./providers/registry.js";
import { FixtureProvider } from "./providers/fixture/index.js";
import { registerProviders } from "./providers/routes.js";
import { GoogleAuth } from "./providers/youtube/oauth.js";
import { YouTubeApi } from "./providers/youtube/api.js";
import { SponsorBlock } from "./providers/youtube/sponsorblock.js";
import { YtDlp } from "./providers/youtube/ytdlp.js";
import {
  YouTubeProvider,
  registerYouTubeRoutes,
} from "./providers/youtube/index.js";
import { JellyfinProvider, registerJellyfinRoutes } from "./providers/jellyfin/index.js";
import { TokenStore } from "./store.js";
import { registerMpeg1 } from "./transcode/mpeg1.js";
const require = createRequire(import.meta.url);
export async function buildApp(
  config: Config,
  deps: { auth?: GoogleAuth; registry?: ProviderRegistry } = {},
) {
  const app = Fastify({
    trustProxy: true,
    logger: process.env.NODE_ENV !== "test",
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(websocket);
  app.setErrorHandler((e, req, reply) => {
    if (e instanceof AppError) {
      if (e.status >= 500) req.log.warn({ code: e.code, reason: e.message }, "Request failed");
      return reply.code(e.status).send({ error: e.message, code: e.code });
    }
    const err = e as { statusCode?: number; validation?: unknown };
    if (err.statusCode === 429)
      return reply.code(429).send({ error: "Too many attempts", code: "busy" });
    if (err.validation || err.statusCode === 400)
      return reply
        .code(400)
        .send({ error: "Invalid request", code: "bad_request" });
    req.log.error(e);
    return reply
      .code(500)
      .send({ error: "Internal error", code: "upstream_error" });
  });
  registerAuth(app, config);
  app.get("/api/health", async () => ({ ok: true }));
  const registry = deps.registry ?? new ProviderRegistry();
  const auth =
    deps.auth ??
    new GoogleAuth(
      config.google,
      new TokenStore(config.dataDir, config.secret),
    );
  const youtube = new YouTubeProvider(
    config,
    auth,
    new YouTubeApi(auth),
    new YtDlp(config.ytdlpBin, config.ytdlpCookies),
    (e) =>
      app.log.warn(
        { reason: e instanceof Error ? e.message : String(e) },
        "YouTube channel skipped in feed",
      ),
    new SponsorBlock(config.sponsorBlockUrl),
  );
  registry.add(youtube);
  const jellyfin = new JellyfinProvider(new TokenStore(config.dataDir, config.secret), fetch, () => app.log.warn('Jellyfin home section unavailable'));
  registry.add(jellyfin);
  registerJellyfinRoutes(app, jellyfin);
  registerYouTubeRoutes(app, config, auth, () => youtube.clear());
  if (config.devFixtures) {
    const fixture = new FixtureProvider(config.fixturesDir);
    registry.add(fixture);
    app.get('/api/p/fixture/debug/progress',async()=>fixture.progress);
  }
  registerProviders(app, registry, config.ffmpegBin);
  registerMpeg1(app, config, registry);
  await app.register(staticFiles, {
    root: config.publicDir,
    index: "index.html",
  });
  for (const [url, pkg, file] of [
    ["/vendor/mediabunny.mjs", "mediabunny", "dist/bundles/mediabunny.min.mjs"],
    [
      "/vendor/jsmpeg.min.js",
      "@cycjimmy/jsmpeg-player",
      "dist/jsmpeg-player.umd.min.js",
    ],
  ]) {
    const root =
      pkg === "mediabunny"
        ? join(dirname(require.resolve(pkg)), "../..")
        : join(dirname(require.resolve(pkg)), "..");
    app.get(url, (_req, reply) =>
      reply.type("text/javascript").sendFile(file, root),
    );
  }
  return app;
}
export async function main() {
  const config = loadConfig();
  const app = await buildApp(config);
  await app.listen({ host: "0.0.0.0", port: config.port });
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      void app.close();
    });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
