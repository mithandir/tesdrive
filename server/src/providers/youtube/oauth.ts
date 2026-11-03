import type { Config } from "../../config.js";
import { TokenStore } from "../../store.js";
import { AppError } from "../../errors.js";
type Google = NonNullable<Config["google"]>;
export function buildAuthUrl(google: Google, state: string) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: google.clientId,
    redirect_uri: google.redirectUri,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/youtube.readonly",
    access_type: "offline",
    prompt: "consent",
    state,
  }).toString();
  return u.href;
}
export class GoogleAuth {
  private access?: { token: string; expiresAt: number };
  private refreshing?: Promise<string>;
  constructor(
    private google: Google | null,
    private store: TokenStore,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  buildAuthUrl(state: string) {
    if (!this.google)
      throw new AppError("bad_request", "Google OAuth not configured");
    return buildAuthUrl(this.google, state);
  }
  async isConnected() {
    return !!this.google && !!(await this.store.get("youtube"));
  }
  private async token(params: Record<string, string>) {
    if (!this.google)
      throw new AppError("not_connected", "Google OAuth not configured");
    let r: Response;
    try {
      r = await this.fetchImpl("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          ...params,
          client_id: this.google.clientId,
          client_secret: this.google.clientSecret,
        }),
      });
    } catch {
      throw new AppError("upstream_error", "Google token service unavailable");
    }
    const data = (await r.json()) as any;
    if (!r.ok) {
      if (data.error === "invalid_grant") {
        this.access = undefined;
        await this.store.delete("youtube");
        throw new AppError("not_connected", "Reconnect YouTube");
      }
      throw new AppError("upstream_error", "Google token request failed");
    }
    if (typeof data.access_token !== "string")
      throw new AppError("upstream_error", "Invalid Google token response");
    this.access = {
      token: data.access_token,
      expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
    };
    return data;
  }
  async exchangeCode(code: string) {
    if (!this.google)
      throw new AppError("bad_request", "Google OAuth not configured");
    const data = await this.token({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.google.redirectUri,
    });
    if (data.refresh_token)
      await this.store.set("youtube", { refreshToken: data.refresh_token });
    else if (!(await this.store.get("youtube"))) {
      this.access = undefined;
      throw new AppError(
        "not_connected",
        "Google did not return an offline token",
      );
    }
  }
  async getAccessToken(force = false): Promise<string> {
    if (!force && this.access && this.access.expiresAt > Date.now() + 60000)
      return this.access.token;
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const saved = await this.store.get<{ refreshToken: string }>("youtube");
      if (!saved) throw new AppError("not_connected", "Connect YouTube");
      const data = await this.token({
        grant_type: "refresh_token",
        refresh_token: saved.refreshToken,
      });
      return data.access_token as string;
    })();
    try {
      return await this.refreshing;
    } finally {
      this.refreshing = undefined;
    }
  }
  async disconnect() {
    const saved = await this.store.get<{ refreshToken: string }>("youtube");
    this.access = undefined;
    await this.store.delete("youtube");
    if (saved)
      try {
        await this.fetchImpl(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(saved.refreshToken)}`,
          { method: "POST" },
        );
      } catch {}
  }
}
