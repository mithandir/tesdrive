import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
export default function setup() {
  if (
    existsSync(
      fileURLToPath(
        new URL("./fixtures/media/demo-video.mp4", import.meta.url),
      ),
    ) &&
    existsSync(
      fileURLToPath(
        new URL("./fixtures/media/demo-audio.m4a", import.meta.url),
      ),
    )
  )
    return;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  } catch {
    return;
  }
  execFileSync(
    "bash",
    [fileURLToPath(new URL("../../scripts/make-fixtures.sh", import.meta.url))],
    { stdio: "inherit" },
  );
}
