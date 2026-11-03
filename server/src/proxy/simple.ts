import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import type { FastifyRequest, FastifyReply } from 'fastify';
import type { Upstream } from '../providers/types.js';
import { AppError } from '../errors.js';
export async function proxySimple(req: FastifyRequest, reply: FastifyReply, upstream: Upstream, contentType?: string) {
 if(req.raw.aborted || reply.raw.destroyed) return reply;
 const controller = new AbortController();
 let stream: Readable | undefined;
 const abort = () => { controller.abort(); stream?.destroy(); };
 reply.raw.once('close', abort);
 try {
  if (upstream.url.startsWith('file:')) {
   const path = fileURLToPath(upstream.url);
   await stat(path);
   stream = createReadStream(path);
  } else {
   const res = await fetch(upstream.url, {headers: upstream.headers, signal: controller.signal, redirect:'error'});
   if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new AppError(res.status === 404 ? 'not_found' : 'upstream_error', 'Media request failed');
   }
   contentType ??= res.headers.get('content-type') ?? 'application/octet-stream';
   stream = Readable.fromWeb(res.body as any);
  }
  // Replace transport errors, which can include private upstream URLs.
  const safe = Readable.from((async function* () {
   try { for await (const chunk of stream!) yield chunk; }
   catch { throw new AppError('upstream_error', 'Media stream failed'); }
  })());
  safe.once('close', abort);
  if(controller.signal.aborted) { safe.destroy(); return reply; }
  return reply.type(contentType ?? 'application/octet-stream').send(safe);
 } catch (e) {
  reply.raw.off('close', abort);
  if (e instanceof AppError) throw e;
  throw new AppError((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'not_found' : 'upstream_error', 'Media request failed');
 }
}
