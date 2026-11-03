import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import type { FastifyRequest, FastifyReply } from "fastify";
import { AppError } from "../errors.js";
const CAP = 8 * 1024 * 1024;
export function planRange(
  header: string | undefined,
  total: number | undefined,
  cap = CAP,
): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "bytes=0-");
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (total === undefined || suffix <= 0 || !Number.isSafeInteger(suffix))
      return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Number(m[2]) : start + cap - 1;
  }
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    (total !== undefined && start >= total)
  )
    return null;
  end = Math.min(
    end,
    start + cap - 1,
    total === undefined ? Infinity : total - 1,
  );
  return { start, end };
}
type Upstream = {
  url: string;
  headers: Record<string, string>;
  contentLength?: number;
};
export async function proxyMedia(
  req: FastifyRequest,
  reply: FastifyReply,
  getUpstream: () => Promise<Upstream>,
  invalidate?: () => void,
  kind: "video" | "audio" = "video",
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  // IncomingMessage.close can mean the request was fully read, not that the response disconnected.
  reply.raw.once("close", abort);
  req.raw.once("aborted", abort);
  const cleanup = () => {
    reply.raw.off("close", abort);
    req.raw.off("aborted", abort);
  };
  reply.raw.once("finish", cleanup);
  const rejectRange = (total?: number) =>
    reply
      .code(416)
      .header("Content-Range", `bytes */${total ?? "*"}`)
      .send();
  const send = (
    stream: Readable,
    start: number,
    end: number,
    total: number,
  ) => {
    reply
      .code(206)
      .headers({
        "Accept-Ranges": "bytes",
        "Content-Type": kind === "video" ? "video/mp4" : "audio/mp4",
        "Cache-Control": "private, max-age=300",
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${total}`,
      });
    controller.signal.addEventListener("abort", () => stream.destroy(), {
      once: true,
    });
    stream.once("close", cleanup);
    return reply.send(stream);
  };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const upstream = await getUpstream();
      const url = new URL(upstream.url);
      if (url.protocol === "file:") {
        const path = fileURLToPath(url);
        const total = (await stat(path)).size;
        const range = planRange(req.headers.range, total);
        if (!range) return rejectRange(total);
        return send(
          createReadStream(path, range),
          range.start,
          range.end,
          total,
        );
      }
      if (!["https:", "http:"].includes(url.protocol))
        throw new AppError("upstream_error", "Unsupported upstream protocol");
      let total = upstream.contentLength;
      if (req.headers.range?.startsWith("bytes=-") && total === undefined) {
        const head = await fetch(url, {
          method: "HEAD",
          headers: upstream.headers,
          signal: controller.signal,
        });
        if ([403, 410].includes(head.status) && attempt === 0) {
          invalidate?.();
          continue;
        }
        if (head.ok && head.headers.has("content-length"))
          total = Number(head.headers.get("content-length"));
      }
      const range = planRange(req.headers.range, total);
      if (!range) return rejectRange(total);
      const headers = new Headers(upstream.headers);
      headers.set("Range", `bytes=${range.start}-${range.end}`);
      headers.set("Accept-Encoding", "identity");
      const res = await fetch(url, { headers, signal: controller.signal });
      if ([403, 410].includes(res.status) && attempt === 0) {
        await res.body?.cancel();
        invalidate?.();
        continue;
      }
      if (res.status === 416) {
        await res.body?.cancel();
        return reply
          .code(416)
          .header(
            "Content-Range",
            res.headers.get("content-range") ?? `bytes */${total ?? "*"}`,
          )
          .send();
      }
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        res.headers.get("content-range") ?? "",
      );
      if (res.status !== 206 || !match || !res.body) {
        await res.body?.cancel();
        throw new AppError(
          "upstream_error",
          "Upstream did not return a valid byte range",
        );
      }
      const [, a, b, t] = match.map(Number);
      if (a !== range.start || b > range.end || b < a || t <= b) {
        await res.body.cancel();
        throw new AppError("upstream_error", "Invalid upstream byte range");
      }
      return send(Readable.fromWeb(res.body as any), a, b, t);
    }
    throw new AppError("upstream_error", "Media URL expired");
  } catch (e) {
    cleanup();
    if (e instanceof AppError) throw e;
    throw new AppError("upstream_error", "Media request failed");
  }
}
