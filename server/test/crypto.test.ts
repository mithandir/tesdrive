// crypto.test.ts
import { describe, it, expect } from "vitest";
import { sign, verify, encrypt, decrypt } from "../src/crypto.js";
import { createSessionValue, verifySessionValue } from "../src/auth/session.js";
const S = "s".repeat(32);
describe("crypto", () => {
  it("sign/verify roundtrip and tamper detection", () => {
    const v = sign("hello", S);
    expect(verify(v, S)).toBe("hello");
    expect(verify(v.replace("hello", "hellp"), S)).toBeNull();
    expect(verify(v, "t".repeat(32))).toBeNull();
  });
  it("encrypt/decrypt roundtrip", () => {
    const c = encrypt("secret-token", S);
    expect(c).not.toContain("secret-token");
    expect(decrypt(c, S)).toBe("secret-token");
    expect(() => decrypt(c, "t".repeat(32))).toThrow();
  });
  it("session expires", () => {
    const now = Date.now();
    const v = createSessionValue(S, now);
    expect(verifySessionValue(v, S, now + 1000)).toBe(true);
    expect(verifySessionValue(v, S, now + 91 * 86400_000)).toBe(false);
  });
});
