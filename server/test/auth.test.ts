import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/index.js";
import { loadConfig } from "../src/config.js";

function cfg() {
  return loadConfig({
    PUBLIC_URL: "http://localhost",
    APP_PIN: "2468",
    APP_SECRET: "s".repeat(32),
    DATA_DIR: mkdtempSync(join(tmpdir(), "td-")),
  });
}
describe("auth", () => {
  it("health is public, api is protected", async () => {
    const app = await buildApp(cfg());
    expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
    const r = await app.inject("/api/providers");
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe("unauthorized");
  });
  it("login sets cookie that grants access", async () => {
    const app = await buildApp(cfg());
    const bad = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { pin: "0000" },
    });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { pin: "2468" },
    });
    expect(ok.statusCode).toBe(204);
    const cookie = ok.cookies.find((c) => c.name === "td_session")!;
    expect(cookie.httpOnly).toBe(true);
    const st = await app.inject({
      url: "/api/auth/status",
      cookies: { td_session: cookie.value },
    });
    expect(st.json()).toEqual({ authenticated: true });
    const p = await app.inject({
      url: "/api/providers",
      cookies: { td_session: cookie.value },
    });
    expect(p.statusCode).toBe(200);
  });
  it("rate limits login", async () => {
    const app = await buildApp(cfg());
    let last = 0;
    for (let i = 0; i < 6; i++)
      last = (
        await app.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { pin: "x" },
        })
      ).statusCode;
    expect(last).toBe(429);
  });
});
