import { describe, it, expect } from "vitest";
import info from "./fixtures/ytdlp-video.json" with { type: "json" };
import { selectFormats } from "../src/providers/youtube/formats.js";
describe("selectFormats", () => {
  it("picks best avc1 <= requested and best m4a", () => {
    const s = selectFormats(info as any, 720);
    expect(s.video.format_id).toBe("136");
    expect(s.audio.format_id).toBe("140");
    expect(s.qualities).toEqual([360, 480, 720, 1080]);
    expect(s.quality).toBe(720);
  });
  it("defaults to 720 and falls back to lowest when nothing fits", () => {
    expect(selectFormats(info as any).video.format_id).toBe("136");
    expect(selectFormats(info as any, 144).video.format_id).toBe("134");
  });
  it("rejects live", () => {
    expect(() =>
      selectFormats({ ...(info as any), is_live: true }, 720),
    ).toThrow(/live/i);
  });
  it.each([
    { label: "missing", formats: undefined },
    { label: "empty", formats: [] },
    {
      label: "storyboard-only",
      formats: [{
        format_id: "sb0",
        ext: "mhtml",
        acodec: "none",
        vcodec: "none",
        protocol: "mhtml",
        url: "https://example.test/storyboard",
      }],
    },
    {
      label: "HLS-only",
      formats: info.formats.filter((f) => f.protocol === "m3u8_native"),
    },
  ])("explains why $label metadata cannot play", ({ formats }) => {
    expect(() => selectFormats({ ...info, formats })).toThrow(
      expect.objectContaining({
        code: "unsupported",
        message: expect.stringContaining(
          "separate H.264 video and AAC audio streams over HTTPS",
        ),
      }),
    );
  });
});

it('breaks video bitrate ties and rejects upcoming media',()=>{
 const copy=structuredClone(info); const video=copy.formats.find(f=>f.format_id==='136')!;
 copy.formats.push({...video,format_id:'better',tbr:video.tbr+100});
 expect(selectFormats(copy as any,720).video.format_id).toBe('better');
 expect(()=>selectFormats({...info,live_status:'is_upcoming'} as any)).toThrow(/live/i);
});
