import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { WebSocket } from "ws";
import { buildFfmpegArgs, activeTranscodes } from "../src/transcode/mpeg1.js";
import { buildApp } from "../src/index.js";
import { config } from "./helpers.js";
it("builds ffmpeg args with input readrate, seek, headers and quality cap", () => {
  const args = buildFfmpegArgs({
    input: "https://x/v",
    headers: { "User-Agent": "UA" },
    start: 12.5,
    quality: 720,
  });
  expect(args).toEqual([
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    "12.5",
    "-readrate",
    "1",
    "-headers",
    "User-Agent: UA\r\n",
    "-i",
    "https://x/v",
    "-an",
    "-vf",
    "scale=-2:720",
    "-r",
    "30",
    "-c:v",
    "mpeg1video",
    "-b:v",
    "2500k",
    "-bf",
    "0",
    "-f",
    "mpegts",
    "pipe:1",
  ]);
  const local = buildFfmpegArgs({
    input: "file:///tmp/test%20clip.mp4",
    headers: {},
    start: 0,
    quality: 480,
  });
  expect(local).toContain("/tmp/test clip.mp4");
  expect(local).not.toContain("-headers");
  expect(local).toContain("1200k");
  expect(
    buildFfmpegArgs({ input: "x", headers: {}, start: 0, quality: 1080 }),
  ).toContain("scale=-2:720");
});
let ffmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  ffmpeg = false;
}
it.skipIf(!ffmpeg)(
  "streams binary MPEG-TS, rejects unauthenticated, enforces busy and kills on close",
  async () => {
    const app = await buildApp(config());
    const addr = await app.listen({ host: "127.0.0.1", port: 0 });
    const url =
      addr.replace("http:", "ws:") +
      "/ws/mpeg1?provider=fixture&id=demo&q=360&start=0";
    const clients: WebSocket[] = [];
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on("unexpected-response", (_req, res) => {
          res.resume();
          resolve(res.statusCode!);
        });
        ws.on("error", reject);
      });
      expect(status).toBe(401);
      const login = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { pin: "2468" },
      });
      const opts = {
        headers: { cookie: `td_session=${login.cookies[0].value}` },
      };
      const ws = new WebSocket(url, opts);
      clients.push(ws);
      const first = await new Promise<Buffer>((resolve, reject) => {
        ws.once("message", (data, isBinary) => {
          expect(isBinary).toBe(true);
          resolve(data as Buffer);
        });
        ws.once("error", reject);
        ws.once("close", (code, reason) =>
          reject(new Error(`${code} ${reason}`)),
        );
      });
      expect(first[0]).toBe(0x47);
      expect(activeTranscodes()).toBe(1);
      const second = new WebSocket(url, opts);
      clients.push(second);
      expect(
        await new Promise<number>((resolve) => second.once("close", resolve)),
      ).toBe(4429);
      ws.close();
      await expect.poll(() => activeTranscodes(), { timeout: 2000 }).toBe(0);
    } finally {
      for (const c of clients) c.terminate();
      await app.close();
    }
  },
  15000,
);

it("does not expose upstream URLs in ffmpeg error close reasons", async () => {
  const { default: Fastify } = await import("fastify");
  const { default: websocket } = await import("@fastify/websocket");
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const { registerMpeg1 } = await import("../src/transcode/mpeg1.js");
  const { ProviderRegistry } = await import("../src/providers/registry.js");
  const { FixtureProvider } = await import("../src/providers/fixture/index.js");
  const c = config();
  const p = new FixtureProvider(c.fixturesDir);
  p.upstream = async () => ({ url: "https://media.googlevideo.com/video?secret=credential", headers: {} });
  const registry = new ProviderRegistry(); registry.add(p);
  const app = Fastify();
  await app.register(websocket);
  registerMpeg1(app, c, registry, (() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    setTimeout(() => {
      child.stderr.write("Error opening input https://media.googlevideo.com/video?secret=credential\n");
      child.emit("close", 1);
    }, 10);
    return child;
  }) as any);
  await app.ready();
  const ws = await app.injectWS("/ws/mpeg1?provider=fixture&id=demo");
  try {
    const result = await new Promise<{ code: number; reason: string }>((resolve) => ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() })));
    expect(result).toEqual({ code: 4500, reason: "Transcode failed" });
    expect(activeTranscodes()).toBe(0);
  } finally { ws.terminate(); await app.close(); }
});
