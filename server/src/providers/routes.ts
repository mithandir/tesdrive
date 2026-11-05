import type { FastifyInstance } from "fastify";
import { ProviderRegistry } from "./registry.js";
import { AppError } from "../errors.js";
import { proxySimple } from "../proxy/simple.js";
import { streamAudio, stopAudioTranscodes } from "../transcode/audio.js";
import type { ProgressEvent } from "./types.js";
export function index(value: unknown): number | undefined {
 if(value === undefined) return;
 if(typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
 throw new AppError('bad_request', 'Invalid track index');
 return Number(value);
}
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
  ffmpegBin = "ffmpeg",
) {
  app.addHook("preClose", async () => stopAudioTranscodes(app));
  app.get<{
    Params: { provider: string; id: string; kind: string };
    Querystring: { q?: string; audio?: string; track?: string; start?: string };
  }>("/api/p/:provider/media/:id/:kind", async (req, reply) => {
    const { provider, id, kind } = req.params;
    if (kind !== "video" && kind !== "audio")
      throw new AppError("not_found", "Unknown media kind");
    const p = registry.get(provider);
    const q = quality(req.query.q);
    const mode = typeof p.audioMode === 'function' ? p.audioMode(id) : p.audioMode;
    if(kind === 'audio' && mode === 'transcode') {
      const track = index(req.query.track);
      const start = Number(req.query.start ?? 0);
      if(track === undefined || req.query.start === '' || !Number.isFinite(start) || start < 0 || start > 86400)
        throw new AppError('bad_request', 'Invalid audio parameters');
      return streamAudio(req, reply, await p.upstream(id, kind, q), {track, start, ffmpegBin});
    }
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
    Querystring: { q?: string; audio?: string; track?: string; start?: string };
  }>("/api/p/:provider/resolve/:id", (req) =>
    registry
      .get(req.params.provider)
      .resolve(req.params.id, quality(req.query.q), index(req.query.audio)),
  );

  app.get<{Params:{provider:string;id:string}}>('/api/p/:provider/segments/:id', async(req)=>{
    const p=registry.get(req.params.provider);
    return {segments: p.segments ? await p.segments(req.params.id) : []};
  });
  app.get<{Params:{provider:string;id:string};Querystring:{type?:string;w?:string}}>('/api/p/:provider/image/:id', async(req,reply)=>{
    const p=registry.get(req.params.provider);
    const type=req.query.type ?? 'Primary', width=index(req.query.w) ?? 640;
    if(!['Primary','Backdrop','Thumb'].includes(type) || width<64 || width>1920) throw new AppError('bad_request','Invalid image parameters');
    if(!p.image) throw new AppError('not_found','Images unavailable');
    reply.header('Cache-Control','private, max-age=86400');
    return proxySimple(req,reply,await p.image(req.params.id,type as 'Primary'|'Backdrop'|'Thumb',width));
  });
  app.get<{Params:{provider:string;id:string;index:string}}>('/api/p/:provider/subtitles/:id/:index',async(req,reply)=>{
    const i=index(req.params.index)!;
    const p=registry.get(req.params.provider);
    if(!p.subtitle) throw new AppError('not_found','Subtitles unavailable');
    return proxySimple(req,reply,await p.subtitle(req.params.id,i),'text/vtt; charset=utf-8');
  });
  app.post<{Params:{provider:string};Body:ProgressEvent & {id:string}}>('/api/p/:provider/progress',{
    schema:{body:{type:'object',required:['id','position','event'],properties:{
      id:{type:'string',minLength:1,maxLength:200},position:{type:'number',minimum:0},
      event:{type:'string',enum:['start','progress','pause','stop']}
    }}}
  },async(req,reply)=>{
    const p=registry.get(req.params.provider);
    try { await p.reportProgress?.(req.body.id, {event:req.body.event,position:req.body.position}); }
    catch { req.log.warn('Provider progress report failed'); }
    return reply.code(204).send();
  });
}
