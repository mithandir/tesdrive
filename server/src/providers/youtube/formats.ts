import { AppError } from "../../errors.js";
export interface YtFormat {
  format_id: string;
  ext: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  tbr?: number;
  abr?: number;
  protocol?: string;
  url: string;
  filesize?: number;
  filesize_approx?: number;
  http_headers?: Record<string, string>;
}
export interface YtInfo {
  id: string;
  title: string;
  channel?: string;
  uploader?: string;
  duration?: number;
  is_live?: boolean;
  live_status?: string;
  thumbnail?: string;
  formats?: YtFormat[];
}
const isHttps = (f: YtFormat) => (f.protocol ?? "https") === "https";
export function selectFormats(info: YtInfo, requested = 720) {
  if (
    info.is_live ||
    info.live_status === "is_live" ||
    info.live_status === "is_upcoming"
  )
    throw new AppError("unsupported", "Live streams are not supported");
  const formats = info.formats ?? [];
  const videos = formats.filter(
    (f) =>
      f.vcodec?.startsWith("avc1") &&
      (f.acodec ?? "none") === "none" &&
      f.ext === "mp4" &&
      isHttps(f) &&
      f.height,
  );
  const audios = formats.filter(
    (f) =>
      f.acodec?.startsWith("mp4a") &&
      (f.vcodec ?? "none") === "none" &&
      f.ext === "m4a" &&
      isHttps(f),
  );
  if (!videos.length || !audios.length)
    throw new AppError(
      "unsupported",
      "YouTube did not provide separate H.264 video and AAC audio streams over HTTPS for this video",
    );
  const byQuality = (a: YtFormat, b: YtFormat) =>
    b.height! - a.height! || (b.tbr ?? 0) - (a.tbr ?? 0);
  const fitting = videos.filter((f) => f.height! <= requested).sort(byQuality);
  const video =
    fitting[0] ?? [...videos].sort((a, b) => a.height! - b.height!)[0];
  const audio = [...audios].sort((a, b) => (b.abr ?? 0) - (a.abr ?? 0))[0];
  const qualities = [...new Set(videos.map((f) => f.height!))].sort(
    (a, b) => a - b,
  );
  return { video, audio, qualities, quality: video.height! };
}
