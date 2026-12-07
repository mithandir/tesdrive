import type { YtInfo } from "./formats.js";
import { AppError } from "../../errors.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
export class YtDlp {
  private cache = new Map<string, { at: number; info: Promise<YtInfo> }>();
  constructor(
    private bin: string,
    private cookies: string | null,
    private ttlMs = 30 * 60_000,
  ) {}
  info(id: string): Promise<YtInfo> {
    if (!/^[\w-]{11}$/.test(id))
      throw new AppError("bad_request", "Invalid video id");
    const hit = this.cache.get(id);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.info;
    const args = [
      "-J",
      "--no-playlist",
      "--no-warnings",
      // The server selects its own video and audio streams from the metadata.
      "--format",
      "all",
      ...(this.cookies ? ["--cookies", this.cookies] : []),
      `https://www.youtube.com/watch?v=${id}`,
    ];
    const info = run(this.bin, args, {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    })
      .then(({ stdout }) => JSON.parse(stdout) as YtInfo)
      .catch((e: any) => {
        this.cache.delete(id);
        if (e.code === "ENOENT" || e.code === "EACCES")
          throw new AppError(
            "upstream_error",
            `yt-dlp not found at "${this.bin}" (install yt-dlp or set YTDLP_BIN)`,
          );
        const line =
          String(e.stderr || e.message || "")
            .trim()
            .split("\n")
            .pop() || "yt-dlp failed";
        if (/\bNo video formats found!/i.test(line))
          throw new AppError(
            "unsupported",
            "YouTube did not provide any streams for this video",
          );
        const hint = /not a bot|sign in/i.test(line)
          ? " (configure YTDLP_COOKIES)"
          : "";
        throw new AppError(
          "upstream_error",
          line.replace(/^ERROR:\s*/, "") + hint,
        );
      });
    this.cache.set(id, { at: Date.now(), info });
    return info;
  }
  invalidate(id: string) {
    this.cache.delete(id);
  }
}
