// store.test.ts
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TokenStore } from "../src/store.js";
describe("TokenStore", () => {
  it("persists encrypted values", async () => {
    const dir = mkdtempSync(join(tmpdir(), "td-"));
    const s = new TokenStore(dir, "s".repeat(32));
    await s.set("youtube", { refreshToken: "rt-123" });
    expect(readFileSync(join(dir, "tokens.json"), "utf8")).not.toContain(
      "rt-123",
    );
    const s2 = new TokenStore(dir, "s".repeat(32));
    expect(await s2.get("youtube")).toEqual({ refreshToken: "rt-123" });
    await s2.delete("youtube");
    expect(await s2.get("youtube")).toBeNull();
  });
});
