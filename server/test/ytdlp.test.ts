import { it, expect } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YtDlp } from "../src/providers/youtube/ytdlp.js";
import info from "./fixtures/ytdlp-video.json";
it("fake binary parses, caches and invalidates", async () => {
  const d = mkdtempSync(join(tmpdir(), "yt-"));
  const bin = join(d, "fake");
  const counter = join(d, "count");
  writeFileSync(
    bin,
    `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(counter)},'x');console.log(${JSON.stringify(JSON.stringify(info))});`,
    { mode: 0o755 },
  );
  const yt = new YtDlp(bin, null);
  expect((await yt.info(info.id)).title).toBe("Test");
  await yt.info(info.id);
  expect(readFileSync(counter, "utf8")).toBe("x");
  yt.invalidate(info.id);
  await yt.info(info.id);
  expect(readFileSync(counter, "utf8")).toBe("xx");
  expect(() => yt.info("--bad")).toThrow("Invalid video id");
});
it("returns metadata when yt-dlp cannot select a format", async () => {
  const d = mkdtempSync(join(tmpdir(), "yt-"));
  try {
    const bin = join(d, "no-format");
    const metadata = {
      id: info.id,
      title: info.title,
      formats: [
        {
          format_id: "sb0",
          ext: "mhtml",
          protocol: "mhtml",
          acodec: "none",
          vcodec: "none",
          url: "https://example.test/storyboard",
        },
      ],
    };
    writeFileSync(
      bin,
      `#!/usr/bin/env node
const formatArg = process.argv.indexOf('--format');
if (formatArg === -1 || process.argv[formatArg + 1] !== 'all') {
  console.error('ERROR: Requested format is not available. Use --list-formats for a list of available formats');
  process.exit(1);
}
console.log(JSON.stringify(${JSON.stringify(metadata)}));`,
      { mode: 0o755 },
    );
    await expect(new YtDlp(bin, null).info(info.id)).resolves.toEqual(metadata);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
it("explains when yt-dlp finds no streams at all", async () => {
  const d = mkdtempSync(join(tmpdir(), "yt-"));
  try {
    const bin = join(d, "empty-formats");
    writeFileSync(
      bin,
      `#!/usr/bin/env node
console.error('ERROR: [youtube] No video formats found!');
process.exit(1);`,
      { mode: 0o755 },
    );
    await expect(new YtDlp(bin, null).info(info.id)).rejects.toMatchObject({
      code: "unsupported",
      message: "YouTube did not provide any streams for this video",
    });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
it("fake failure includes cookie hint", async () => {
  const d = mkdtempSync(join(tmpdir(), "yt-"));
  const bin = join(d, "fail");
  writeFileSync(
    bin,
    `#!/usr/bin/env node\nconsole.error("ERROR: Sign in to confirm you're not a bot");process.exit(1);`,
    { mode: 0o755 },
  );
  await expect(new YtDlp(bin, null).info(info.id)).rejects.toMatchObject({
    code: "upstream_error",
    message: expect.stringContaining("YTDLP_COOKIES"),
  });
});
it("missing binary explains how to fix it", async () => {
  await expect(new YtDlp("/nonexistent/yt-dlp", null).info(info.id)).rejects.toMatchObject({
    code: "upstream_error",
    message: expect.stringContaining("YTDLP_BIN"),
  });
});
it("silent failure still has a reason", async () => {
  const d = mkdtempSync(join(tmpdir(), "yt-"));
  const bin = join(d, "silent");
  writeFileSync(bin, `#!/bin/sh\nexit 1\n`, { mode: 0o755 });
  await expect(new YtDlp(bin, null).info(info.id)).rejects.toMatchObject({
    message: expect.stringMatching(/\S/),
  });
});
