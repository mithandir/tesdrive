import type { FastifyInstance } from "fastify";
import { ProviderRegistry } from "./registry.js";
import { AppError } from "../errors.js";
import { proxyMedia } from "../proxy/stream.js";
export function quality(value: unknown): number | undefined {
  if (value === undefined) return;
  const q = Number(value);
  if (!Number.isInteger(q) || q < 144 || q > 2160)
    throw new AppError("bad_request", "Invalid quality");
  return q;
}
export function registerProviders(
  app: FastifyInstance,
  registry: ProviderRegistry,
) {
  app.get<{
    Params: { provider: string; id: string; kind: string };
    Querystring: { q?: string };
  }>("/api/p/:provider/media/:id/:kind", (req, reply) => {
    const { provider, id, kind } = req.params;
    if (kind !== "video" && kind !== "audio")
      throw new AppError("not_found", "Unknown media kind");
    const p = registry.get(provider);
    const q = quality(req.query.q);
    return proxyMedia(
      req,
      reply,
      () => p.upstream(id, kind, q),
      () => p.invalidate?.(id),
      kind,
    );
  });
  app.get("/api/providers", () =>
    Promise.all(registry.all().map((p) => p.status())),
  );
  for (const action of ["feed", "subscriptions"] as const)
    app.get<{
      Params: { provider: string };
      Querystring: { pageToken?: string };
    }>(`/api/p/:provider/${action}`, (req) =>
      registry.get(req.params.provider)[action](req.query.pageToken),
    );
  app.get<{
    Params: { provider: string; channelId: string };
    Querystring: { pageToken?: string };
  }>("/api/p/:provider/channel/:channelId", (req) =>
    registry
      .get(req.params.provider)
      .channel(req.params.channelId, req.query.pageToken),
  );
  app.get<{
    Params: { provider: string };
    Querystring: { q?: string; pageToken?: string };
  }>("/api/p/:provider/search", (req) => {
    if (
      typeof req.query.q !== "string" ||
      !req.query.q.trim() ||
      req.query.q.length > 200
    )
      throw new AppError("bad_request", "Search query required");
    return registry
      .get(req.params.provider)
      .search(req.query.q, req.query.pageToken);
  });
  app.get<{
    Params: { provider: string; id: string };
    Querystring: { q?: string };
  }>("/api/p/:provider/resolve/:id", (req) =>
    registry
      .get(req.params.provider)
      .resolve(req.params.id, quality(req.query.q)),
  );
}
