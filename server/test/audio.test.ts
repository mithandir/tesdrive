import {it,expect} from 'vitest';
import {buildAudioArgs} from '../src/transcode/audio.js';
it('builds seekable MP3 args without readrate and rejects header injection',()=>{
 const args=buildAudioArgs({input:'http://x',headers:{Authorization:'secret'},start:5.5,track:2});
 expect(args).toEqual(['-hide_banner','-loglevel','error','-ss','5.5','-headers','Authorization: secret\r\n','-i','http://x','-map','0:2','-vn','-sn','-dn','-ac','2','-c:a','libmp3lame','-b:a','160k','-f','mp3','pipe:1']);
 expect(buildAudioArgs({input:'file:///tmp/a%20b',headers:{x:'ignored'},start:0,track:1})).toContain('/tmp/a b');
 expect(()=>buildAudioArgs({input:'http://x',headers:{x:'a\r\nb'},start:0,track:1})).toThrow();
});
import {loginApp} from './helpers.js';
import {activeAudioTranscodes} from '../src/transcode/audio.js';
import {execFileSync} from 'node:child_process';
let ffmpeg=true;try{execFileSync('ffmpeg',['-version'],{stdio:'ignore'});}catch{ffmpeg=false;}
it.skipIf(!ffmpeg)('transcodes multi track 2 at 5 seconds to MP3, ignores ranges and rejects bad args',async()=>{
 const {app,cookies}=await loginApp();
 try{
 for(const args of ['','track=-1','track=1.5','track=2&start=-1','track=2&start=86401','track=2&start=NaN']){
  expect((await app.inject({url:'/api/p/fixture/media/multi/audio?'+args,cookies})).statusCode).toBe(400);
 }
 const r=await app.inject({url:'/api/p/fixture/media/multi/audio?track=2&start=5',cookies,headers:{range:'bytes=0-99'}});
 expect(r.statusCode).toBe(200);expect(r.headers['content-type']).toBe('audio/mpeg');
 expect(r.headers['content-length']).toBeUndefined();expect(r.headers['cache-control']).toBe('no-store');
 expect(r.rawPayload.length).toBeGreaterThan(10000);
 expect(r.rawPayload.subarray(0,3).toString()==='ID3'||(r.rawPayload[0]===255&&(r.rawPayload[1]&224)===224)).toBe(true);
 const fail=await app.inject({url:'/api/p/fixture/media/multi/audio?track=999',cookies});
 expect(fail.statusCode).toBe(502);expect(fail.json().code).toBe('upstream_error');expect(fail.body).not.toContain('.mkv');
 await expect.poll(activeAudioTranscodes).toBe(0);
 }finally{await app.close();}
});
import {createServer,get} from 'node:http';
import {buildApp} from '../src/index.js';
import {config} from './helpers.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {FixtureProvider} from '../src/providers/fixture/index.js';
it.skipIf(!ffmpeg)('kills a real ffmpeg process when the client aborts before output',async()=>{
 let connected=false,closed=false;
 const upstream=createServer((req,_res)=>{connected=true;req.socket.once('close',()=>{closed=true;});});
 await new Promise<void>(r=>upstream.listen(0,'127.0.0.1',r));
 const c=config(),p=new FixtureProvider(c.fixturesDir),registry=new ProviderRegistry();
 p.id='slow';p.upstream=async()=>({url:'http://127.0.0.1:'+(upstream.address() as any).port,headers:{}});
 registry.add(p);
 const app=await buildApp(c,{registry});
 const addr=await app.listen({host:'127.0.0.1',port:0});
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{pin:'2468'}});
 const req=get(addr+'/api/p/slow/media/multi/audio?track=1',{headers:{cookie:'td_session='+login.cookies[0].value}});
 req.on('error',()=>{});
 try{
 await expect.poll(()=>connected).toBe(true);
 expect(activeAudioTranscodes()).toBe(1);
 req.destroy();
 await expect.poll(()=>closed).toBe(true);
 await expect.poll(activeAudioTranscodes).toBe(0);
 }finally{req.destroy();await app.close();upstream.closeAllConnections();await new Promise<void>(r=>upstream.close(()=>r()));}
});
