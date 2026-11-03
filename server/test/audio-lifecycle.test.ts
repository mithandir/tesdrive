import {it,expect} from 'vitest';
import Fastify from 'fastify';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {get} from 'node:http';
import {streamAudio,activeAudioTranscodes,stopAudioTranscodes} from '../src/transcode/audio.js';
it('kills the oldest above three audio streams, kills on client abort and closes all on shutdown',async()=>{
 const children:any[]=[];
 const spawn=()=>{
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),killed:false,kill(signal:string){expect(signal).toBe('SIGKILL');this.killed=true;setImmediate(()=>this.emit('close',null));}});
  children.push(child);setImmediate(()=>child.stdout.write(Buffer.from('ID3test')));
  return child;
 };
 const app=Fastify();
 app.get('/',(req,reply)=>streamAudio(req,reply,{url:'file:///unused',headers:{}},{track:1,start:0},spawn as any));
 app.addHook('preClose',async()=>stopAudioTranscodes(app));
 const address=await app.listen({host:'127.0.0.1',port:0});
 const clients:ReturnType<typeof get>[]=[];
 const open=()=>new Promise<void>((resolve,reject)=>{
  const req=get(address,res=>{res.once('data',()=>resolve());res.on('error',()=>{});res.resume();});
  clients.push(req);req.on('error',reject);
 });
 try{
  await open();await open();await open();
  expect(activeAudioTranscodes()).toBe(3);
  await open();expect(children[0].killed).toBe(true);expect(activeAudioTranscodes()).toBe(3);
  clients[3].destroy();
  await expect.poll(()=>children[3].killed).toBe(true);
  await expect.poll(activeAudioTranscodes).toBe(2);
  await app.close();
  expect(children.every(c=>c.killed)).toBe(true);
  expect(activeAudioTranscodes()).toBe(0);
 }finally{clients.forEach(c=>c.destroy());await app.close();}
});
