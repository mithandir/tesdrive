import { it, expect } from "vitest";
import { loginApp } from "./helpers.js";
it("lists providers and fixture feed", async () => {
  const { app, cookies } = await loginApp();
  try {
    expect(
      (await app.inject({ url: "/api/providers", cookies })).json(),
    ).toContainEqual(
      expect.objectContaining({ id: "fixture", connected: true }),
    );
    expect(
      (await app.inject({ url: "/api/p/fixture/feed", cookies })).json()
        .items[0].id,
    ).toBe("demo");
    expect(
      (await app.inject({ url: "/api/p/fixture/resolve/demo", cookies })).json()
        .videoUrl,
    ).toBe("/api/p/fixture/media/demo/video?q=360");
    expect(
      (await app.inject({ url: "/api/p/nope/feed", cookies })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: "/api/p/fixture/search", cookies })).statusCode,
    ).toBe(400);
  } finally {
    await app.close();
  }
});
