import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Provider, PlaybackInfo } from "../types.js";
import { AppError } from "../../errors.js";
const DEMO = {
  id: "demo",
  title: "Demo test pattern",
  channelTitle: "Fixtures",
  channelId: "fx",
  duration: 10,
};
export class FixtureProvider implements Provider {
  id = "fixture";
  name = "Fixture";
  constructor(private fixturesDir: string) {}
  async status() {
    return { id: this.id, name: this.name, connected: true };
  }
  async feed() {
    return { items: [DEMO] };
  }
  async search() {
    return this.feed();
  }
  async channel() {
    return this.feed();
  }
  async subscriptions() {
    return { items: [{ id: "fx", title: "Fixtures" }] };
  }
  async resolve(id: string): Promise<PlaybackInfo> {
    this.check(id);
    return {
      ...DEMO,
      provider: this.id,
      width: 640,
      height: 360,
      quality: 360,
      qualities: [360],
      videoUrl: "/api/p/fixture/media/demo/video?q=360",
      audioUrl: "/api/p/fixture/media/demo/audio",
      videoCodec: "avc1.4d401e",
      audioMime: "audio/mp4",
    };
  }
  private check(id: string) {
    if (id !== "demo") throw new AppError("not_found", "Unknown fixture");
  }
  async upstream(id: string, kind: "video" | "audio") {
    this.check(id);
    return {
      url: pathToFileURL(
        join(
          this.fixturesDir,
          kind === "video" ? "demo-video.mp4" : "demo-audio.m4a",
        ),
      ).href,
      headers: {},
    };
  }
}
