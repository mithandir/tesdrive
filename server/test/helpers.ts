import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/index.js";
export function config(extra: Record<string, string> = {}) {
  return loadConfig({
    PUBLIC_URL: "http://localhost",
    APP_PIN: "2468",
    APP_SECRET: "s".repeat(32),
    DATA_DIR: mkdtempSync(join(tmpdir(), "td-")),
    DEV_FIXTURES: "1",
    ...extra,
  });
}
export async function loginApp() {
  const app = await buildApp(config());
  const r = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { pin: "2468" },
  });
  return {
    app,
    cookies: {
      td_session: r.cookies.find((c) => c.name === "td_session")!.value,
    },
  };
}
