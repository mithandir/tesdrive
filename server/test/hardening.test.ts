import { it, expect } from "vitest";
import { loadConfig } from "../src/config.js";
import { config, loginApp } from "./helpers.js";
import { buildApp } from "../src/index.js";
import { TokenStore } from "../src/store.js";
it("rejects invalid env numbers and public origins", () => {
  const base = {
    PUBLIC_URL: "https://x.test",
    APP_PIN: "1234",
    APP_SECRET: "s".repeat(32),
  };
  for (const extra of [
    { PORT: "NaN" },
    { PORT: "0" },
    { MAX_TRANSCODES: "0" },
    { MAX_TRANSCODES: "1.5" },
    { PUBLIC_URL: "file:///tmp" },
    { PUBLIC_URL: "https://user:pass@x.test" },
  ])
    expect(() => loadConfig({ ...base, ...extra })).toThrow();
});
it("concurrent token updates do not lose keys", async () => {
  const c = config();
  const store = new TokenStore(c.dataDir, c.secret);
  await Promise.all([
    store.set("one", { value: 1 }),
    store.set("two", { value: 2 }),
  ]);
  expect(await store.get("one")).toEqual({ value: 1 });
  expect(await store.get("two")).toEqual({ value: 2 });
});
it("rejects tampered sessions, applies secure flags and limits by forwarded IP", async () => {
  const app = await buildApp(config({ PUBLIC_URL: "https://x.test" }));
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { pin: "2468" },
    });
    expect(login.cookies[0]).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    const cookie = login.cookies[0].value;
    expect(
      (
        await app.inject({
          url: "/api/providers",
          cookies: { td_session: cookie + "x" },
        })
      ).statusCode,
    ).toBe(401);
    for (let i = 0; i < 5; i++)
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { "x-forwarded-for": "192.0.2.1" },
        payload: { pin: "bad" },
      });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/auth/login",
          headers: { "x-forwarded-for": "192.0.2.1" },
          payload: { pin: "2468" },
        })
      ).statusCode,
    ).toBe(429);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/auth/login",
          headers: { "x-forwarded-for": "192.0.2.2" },
          payload: { pin: "2468" },
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await app.inject({
          url: "/api/auth/status",
          cookies: { td_session: cookie },
        })
      ).json().authenticated,
    ).toBe(true);
    expect(
      (await app.inject({ method: "POST", url: "/api/auth/logout" })).cookies[0]
        .value,
    ).toBe("");
  } finally {
    await app.close();
  }
});
it("serves both vendor bundles and protects malformed provider requests", async () => {
  const { app, cookies } = await loginApp();
  try {
    for (const url of ["/vendor/mediabunny.mjs", "/vendor/jsmpeg.min.js"]) {
      const r = await app.inject(url);
      expect(r.statusCode).toBe(200);
      expect(r.headers["content-type"]).toMatch(/javascript/);
      expect(r.rawPayload.length).toBeGreaterThan(10000);
    }
    for (const q of ["NaN", "-1", "720.5"])
      expect(
        (
          await app.inject({
            url: "/api/p/fixture/resolve/demo?q=" + q,
            cookies,
          })
        ).statusCode,
      ).toBe(400);
  } finally {
    await app.close();
  }
});
