export interface Config {
  publicUrl: string;
  port: number;
  dataDir: string;
  pin: string;
  secret: string;
  secureCookies: boolean;
  ytdlpCookies: string | null;
  sponsorBlockUrl: string | null;
  ytdlpBin: string;
  ffmpegBin: string;
  maxTranscodes: number;
  devFixtures: boolean;
  fixturesDir: string;
  publicDir: string;
  google: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  } | null;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): Config {
  const req = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`${k} is required`);
    return v;
  };
  const publicUrl = req("PUBLIC_URL").replace(/\/+$/, "");
  const origin = new URL(publicUrl);
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw new Error("PUBLIC_URL must be an HTTP(S) origin");
  const integer = (
    key: string,
    fallback: number,
    max = Number.MAX_SAFE_INTEGER,
  ) => {
    const n = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1 || n > max)
      throw new Error(`${key} must be a positive integer <= ${max}`);
    return n;
  };
  const secret = req("APP_SECRET");
  if (secret.length < 32)
    throw new Error("APP_SECRET must be at least 32 characters");
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          redirectUri: `${publicUrl}/api/youtube/oauth/callback`,
        }
      : null;
  return {
    publicUrl,
    secret,
    google,
    pin: req("APP_PIN"),
    port: integer("PORT", 8080, 65535),
    dataDir: env.DATA_DIR ?? "/data",
    secureCookies: publicUrl.startsWith("https://"),
    ytdlpCookies: env.YTDLP_COOKIES || null,
    // Empty disables SponsorBlock lookups
    sponsorBlockUrl:
      env.SPONSORBLOCK_URL === undefined
        ? "https://sponsor.ajay.app"
        : env.SPONSORBLOCK_URL || null,
    ytdlpBin: env.YTDLP_BIN ?? "yt-dlp",
    ffmpegBin: env.FFMPEG_BIN ?? "ffmpeg",
    maxTranscodes: integer("MAX_TRANSCODES", 1),
    devFixtures: env.DEV_FIXTURES === "1",
    fixturesDir:
      env.FIXTURES_DIR ??
      new URL("../test/fixtures/media", import.meta.url).pathname,
    publicDir:
      env.PUBLIC_DIR ?? new URL("../../public", import.meta.url).pathname,
  };
}
