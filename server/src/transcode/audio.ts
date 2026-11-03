import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import type { Upstream } from '../providers/types.js';
import { AppError } from '../errors.js';
type Options = {start:number; track:number};
export function buildAudioArgs({input,headers,start,track}:Options & {input:string;headers:Record<string,string>}) {
 const args=['-hide_banner','-loglevel','error','-ss',String(start)];
 const file=input.startsWith('file:');
 if(!file && Object.keys(headers).length) args.push('-headers',Object.entries(headers).map(([k,v])=>{
  if(/[\r\n]/.test(k+v)) throw new AppError('upstream_error','Invalid upstream header');
  return k+': '+v+'\r\n';
 }).join(''));
 args.push('-i',file?fileURLToPath(input):input,'-map','0:'+track,'-vn','-sn','-dn','-ac','2','-c:a','libmp3lame','-b:a','160k','-f','mp3','pipe:1');
 return args;
}
const sessions = new Map<()=>void,FastifyInstance>();
export const activeAudioTranscodes=()=>sessions.size;
export function stopAudioTranscodes(app:FastifyInstance) { for(const [stop,owner] of sessions) if(owner===app) stop(); }
export async function streamAudio(req:FastifyRequest,reply:FastifyReply,upstream:Upstream,options:Options & {ffmpegBin?:string}, spawnImpl:typeof spawn=spawn) {
 if(req.raw.aborted || reply.raw.destroyed) return reply;
 const args=buildAudioArgs({input:upstream.url,headers:upstream.headers,...options});
 while(sessions.size>=3) sessions.keys().next().value!();
 const child=spawnImpl(options.ffmpegBin ?? 'ffmpeg',args,{stdio:['ignore','pipe','pipe']});
 let stopped=false;
 const stop=()=>{
  if(stopped)return; stopped=true;
  sessions.delete(stop);
  child.kill('SIGKILL');
  child.stdout.destroy();
 };
 sessions.set(stop,req.server);
 reply.raw.once('close',stop);
 req.raw.once('aborted',stop);
 child.stderr.resume(); // Never expose stderr, even in server logs.
 const cleanup=()=>{
  sessions.delete(stop);
  reply.raw.off('close',stop);
  req.raw.off('aborted',stop);
 };
 child.once('close',cleanup);
 try {
  // Wait for output before committing headers, so an early failure remains JSON.
  await new Promise<void>((resolve,reject)=>{
   child.stdout.once('readable',()=>{if(child.stdout.readableLength) resolve();});
   child.once('error',()=>reject(new AppError('upstream_error','Unable to start audio transcoder')));
   child.once('close',()=>reject(new AppError('upstream_error','Audio transcode failed')));
  });
  if(stopped) return reply;
  return reply.code(200).type('audio/mpeg').header('Cache-Control','no-store').send(child.stdout);
 } catch(e) { stop(); cleanup(); throw e; }
}
