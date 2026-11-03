import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import { ProviderRegistry } from "../providers/registry.js";
import { quality as parseQuality } from "../providers/routes.js";
let active = 0;
export const activeTranscodes = () => active;
export function buildFfmpegArgs({
  input,
  headers,
  start,
  quality,
}: {
  input: string;
  headers: Record<string, string>;
  start: number;
  quality: number;
}) {
  const file = input.startsWith("file:");
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(start),
    "-readrate",
    "1",
  ];
  if (!file && Object.keys(headers).length) {
    const lines = Object.entries(headers)
      .map(([k, v]) => {
        if (/[\r\n]/.test(k + v)) throw new Error("Invalid upstream header");
        return `${k}: ${v}\r\n`;
      })
      .join("");
    args.push("-headers", lines);
  }
  args.push(
    "-i",
    file ? fileURLToPath(input) : input,
    "-an",
    "-vf",
    `scale=-2:${Math.min(quality, 720)}`,
    "-r",
    "30",
    "-c:v",
    "mpeg1video",
    "-b:v",
    quality <= 480 ? "1200k" : "2500k",
    "-bf",
    "0",
    "-f",
    "mpegts",
    "pipe:1",
  );
  return args;
}
export function registerMpeg1(
  app: FastifyInstance,
  config: Config,
  registry: ProviderRegistry,
  spawnImpl: typeof spawn = spawn,
) {
  const sessions = new Set<() => void>();
  let localActive = 0;
  app.addHook("preClose", async () => {
    for (const stop of sessions) stop();
  });
  app.get<{
    Querystring: { provider?: string; id?: string; q?: string; start?: string };
  }>("/ws/mpeg1", { websocket: true }, (socket, req) => {
    let provider;
    let q: number;
    let start: number;
    const id = req.query.id;
    try {
      if (!req.query.provider || !id || id.length > 200)
        throw new Error("provider and id required");
      provider = registry.get(req.query.provider);
      q = parseQuality(req.query.q) ?? 480;
      start = Number(req.query.start ?? 0);
      if (!Number.isFinite(start) || start < 0)
        throw new Error("Invalid start");
    } catch {
      socket.close(4500, "bad_request");
      return;
    }
    if (localActive >= config.maxTranscodes) {
      socket.close(4429, "busy");
      return;
    }
    active++;
    localActive++;
    let released = false;
    let stopped = false;
    let child: ChildProcess | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stderr = "";
    let sent = false;
    const release = () => {
      if (released) return;
      released = true;
      active--;
      localActive--;
      if (timer) clearInterval(timer);
      sessions.delete(stop);
    };
    const stop = () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (child) child.kill("SIGKILL");
      else release();
      if (socket.readyState === 1) socket.close(1000);
    };
    sessions.add(stop);
    socket.on("close", stop);
    socket.on("error", stop);
    const close = (code: number, reason = "") => {
      release();
      if (socket.readyState === 1)
        socket.close(
          code,
          Buffer.from(reason)
            .subarray(0, 120)
            .toString("utf8")
            .replace(/\uFFFD$/, ""),
        );
    };
    const run = async (attempt: number): Promise<void> => {
      try {
        const upstream = await provider.upstream(id!, "video", q);
        if (stopped) {
          release();
          return;
        }
        stderr = "";
        child = spawnImpl(
          config.ffmpegBin,
          buildFfmpegArgs({
            input: upstream.url,
            headers: upstream.headers,
            start,
            quality: q,
          }),
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        const current = child;
        timer = setInterval(() => {
          if (current.stdout?.isPaused() && socket.bufferedAmount < 1024 * 1024)
            current.stdout.resume();
        }, 100);
        timer.unref();
        current.stdout!.on("data", (chunk: Buffer) => {
          if (socket.readyState !== 1) return;
          sent = true;
          socket.send(chunk, { binary: true }, (err) => {
            if (err) stop();
          });
          if (socket.bufferedAmount > 4 * 1024 * 1024) current.stdout!.pause();
        });
        current.stderr!.on("data", (chunk) => {
          stderr = (stderr + String(chunk)).slice(-4096);
        });
        current.once("error", () => {
          child = undefined;
          close(4500, "Unable to start ffmpeg");
        });
        current.once("close", (code) => {
          child = undefined;
          if (timer) clearInterval(timer);
          if (released) return;
          if (stopped) {
            release();
            return;
          }
          if (
            code !== 0 &&
            !sent &&
            attempt === 0 &&
            /\b(403|410)\b/.test(stderr)
          ) {
            provider.invalidate?.(id!);
            void run(1);
            return;
          }
          close(
            code === 0 ? 1000 : 4500,
            code === 0
              ? ""
              : stderr.trim().split("\n").pop() || "Transcode failed",
          );
        });
      } catch {
        close(4500, "Unable to resolve video");
      }
    };
    void run(0);
  });
}
