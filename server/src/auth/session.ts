// auth/session.ts
import { sign, verify } from "../crypto.js";
export const SESSION_COOKIE = "td_session";
export const SESSION_MAX_AGE_S = 90 * 86400;
export function createSessionValue(secret: string, now = Date.now()): string {
  return sign(`v1:${now + SESSION_MAX_AGE_S * 1000}`, secret);
}
export function verifySessionValue(
  v: string | undefined,
  secret: string,
  now = Date.now(),
): boolean {
  if (!v) return false;
  const raw = verify(v, secret);
  const m = raw?.match(/^v1:(\d+)$/);
  return !!m && Number(m[1]) > now;
}
