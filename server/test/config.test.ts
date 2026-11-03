import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config.js";

const base = {
  PUBLIC_URL: "https://t.example.com",
  APP_PIN: "1234",
  APP_SECRET: "x".repeat(32),
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig(base);
    expect(c.port).toBe(8080);
    expect(c.dataDir).toBe("/data");
    expect(c.maxTranscodes).toBe(1);
    expect(c.secureCookies).toBe(true);
    expect(c.devFixtures).toBe(false);
    expect(c.google).toBeNull();
  });
  it("rejects short secrets and missing pin", () => {
    expect(() => loadConfig({ ...base, APP_SECRET: "short" })).toThrow(
      /APP_SECRET/,
    );
    expect(() => loadConfig({ ...base, APP_PIN: "" })).toThrow(/APP_PIN/);
  });
  it("reads google creds and strips trailing slash", () => {
    const c = loadConfig({
      ...base,
      PUBLIC_URL: "http://localhost:8080/",
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "s",
    });
    expect(c.publicUrl).toBe("http://localhost:8080");
    expect(c.secureCookies).toBe(false);
    expect(c.google).toEqual({
      clientId: "id",
      clientSecret: "s",
      redirectUri: "http://localhost:8080/api/youtube/oauth/callback",
    });
  });
});
