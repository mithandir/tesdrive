// crypto.ts
import {
  createHmac,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  hkdfSync,
} from "node:crypto";
export function sign(value: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(value).digest("base64url");
  return `${value}.${mac}`;
}
export function verify(signed: string, secret: string): string | null {
  const i = signed.lastIndexOf(".");
  if (i < 0) return null;
  const value = signed.slice(0, i);
  const a = Buffer.from(signed.slice(i + 1));
  const b = Buffer.from(sign(value, secret).slice(i + 1));
  return a.length === b.length && timingSafeEqual(a, b) ? value : null;
}
export function safeEqual(a: string, b: string): boolean {
  const ha = createHmac("sha256", "k").update(a).digest();
  const hb = createHmac("sha256", "k").update(b).digest();
  return timingSafeEqual(ha, hb);
}
function key(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", secret, "tes-drive", "token-store", 32),
  );
}
export function encrypt(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data]
    .map((b) => b.toString("base64url"))
    .join(".");
}
export function decrypt(payload: string, secret: string): string {
  const [iv, tag, data] = payload
    .split(".")
    .map((s) => Buffer.from(s, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(secret), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}
