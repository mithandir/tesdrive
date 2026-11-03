import { it, expect } from "vitest";
import { planRange } from "../src/proxy/stream.js";
import { loginApp, config } from "./helpers.js";
import { buildApp } from "../src/index.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { FixtureProvider } from "../src/providers/fixture/index.js";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
it("caps ranges and handles suffix, EOF and invalid inputs", () => {
  const m = 1024 * 1024;
  expect(planRange(undefined, 20 * m)).toEqual({ start: 0, end: 8 * m - 1 });
  expect(planRange("bytes=100-", 20 * m)).toEqual({
    start: 100,
    end: 100 + 8 * m - 1,
  });
  expect(planRange("bytes=100-199", 20 * m)).toEqual({ start: 100, end: 199 });
  expect(planRange(`bytes=${19 * m}-`, 20 * m)).toEqual({
    start: 19 * m,
    end: 20 * m - 1,
  });
  expect(planRange("bytes=-500", 1000)).toEqual({ start: 500, end: 999 });
  expect(planRange("bytes=1000-", 1000)).toBeNull();
  expect(planRange("bytes=10-5", 1000)).toBeNull();
  expect(planRange("bytes=0-1,3-4", 1000)).toBeNull();
});
it.skipIf(
  !existsSync(new URL("./fixtures/media/demo-video.mp4", import.meta.url)),
)("file media preserves range headers and bytes", async () => {
  const { app, cookies } = await loginApp();
  try {
    const r = await app.inject({
      url: "/api/p/fixture/media/demo/video",
      cookies,
      headers: { range: "bytes=0-99" },
    });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.length).toBe(100);
    expect(r.headers["content-range"]).toMatch(/^bytes 0-99\/\d+$/);
    expect(r.headers["content-type"]).toBe("video/mp4");
    expect(r.headers["accept-ranges"]).toBe("bytes");
    expect(
      (await app.inject({ url: "/api/p/fixture/media/demo/video", cookies }))
        .statusCode,
    ).toBe(206);
    const bad = await app.inject({
      url: "/api/p/fixture/media/demo/video",
      cookies,
      headers: { range: "bytes=999999999-" },
    });
    expect(bad.statusCode).toBe(416);
    expect(bad.headers["content-range"]).toMatch(/^bytes \*\//);
  } finally {
    await app.close();
  }
});
it("HTTP forwards capped range and headers, refreshes expired URL once", async () => {
  const seen: string[] = [];
  let invalidated = 0;
  const total = 20 * 1024 * 1024;
  const upstream = createServer((req, res) => {
    if (req.url === "/expired") {
      res.writeHead(403);
      res.end();
      return;
    }
    seen.push(req.headers.range!);
    expect(req.headers["user-agent"]).toBe("UA-x");
    const [a, b] = req.headers.range!.slice(6).split("-").map(Number);
    res.writeHead(206, {
      "content-range": `bytes ${a}-${b}/${total}`,
      "content-length": b - a + 1,
    });
    res.end(Buffer.alloc(b - a + 1, 7));
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const port = (upstream.address() as any).port;
  const c = config();
  const provider = new FixtureProvider(c.fixturesDir);
  provider.id = "remote";
  provider.upstream = async () => ({
    url: `http://127.0.0.1:${port}/${invalidated ? "ok" : "expired"}`,
    headers: { "User-Agent": "UA-x" },
  });
  (provider as any).invalidate = () => invalidated++;
  const registry = new ProviderRegistry();
  registry.add(provider);
  const app = await buildApp(c, { registry });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { pin: "2468" },
    });
    const r = await app.inject({
      url: "/api/p/remote/media/demo/video",
      cookies: { td_session: login.cookies[0].value },
    });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.length).toBe(8388608);
    expect(r.headers["content-range"]).toBe(`bytes 0-8388607/${total}`);
    expect(seen).toEqual(["bytes=0-8388607"]);
    expect(invalidated).toBe(1);
  } finally {
    await app.close();
    await new Promise<void>((r) => upstream.close(() => r()));
  }
});
