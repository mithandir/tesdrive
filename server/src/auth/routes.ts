import type { FastifyInstance, FastifyReply } from "fastify";
import type { Config } from "../config.js";
import { safeEqual } from "../crypto.js";
import { AppError } from "../errors.js";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_S,
  createSessionValue,
  verifySessionValue,
} from "./session.js";
export function registerAuth(app: FastifyInstance, config: Config) {
  const setSession = (reply: FastifyReply) =>
    reply.setCookie(SESSION_COOKIE, createSessionValue(config.secret), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: config.secureCookies,
      maxAge: SESSION_MAX_AGE_S,
    });
  app.post(
    "/api/auth/login",
    {
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: {
        body: {
          type: "object",
          required: ["pin"],
          properties: { pin: { type: "string", maxLength: 128 } },
        },
      },
    },
    async (req, reply) => {
      const { pin } = req.body as { pin: string };
      if (!safeEqual(pin, config.pin))
        throw new AppError("unauthorized", "Wrong PIN");
      setSession(reply);
      reply.code(204).send();
    },
  );
  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" }).code(204).send();
  });
  app.get("/api/auth/status", async (req) => ({
    authenticated: verifySessionValue(
      req.cookies[SESSION_COOKIE],
      config.secret,
    ),
  }));
  const PUBLIC = new Set([
    "/api/health",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/status",
  ]);
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0];
    if (
      !(path.startsWith("/api/") || path.startsWith("/ws/")) ||
      PUBLIC.has(path)
    )
      return;
    if (path === "/api/youtube/oauth/callback") return; // validated by state cookie + session inside handler
    if (!verifySessionValue(req.cookies[SESSION_COOKIE], config.secret))
      throw new AppError("unauthorized", "Login required");
  });
}
