import {it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {SponsorBlock} from '../src/providers/youtube/sponsorblock.js';
import {loginApp} from './helpers.js';
const json=(b:unknown,status=200)=>new Response(JSON.stringify(b),{status,headers:{'content-type':'application/json'}});
it('looks segments up by hash prefix, keeps only this video and caches',async()=>{
 const id='abcdefghijk',prefix=createHash('sha256').update(id).digest('hex').slice(0,4);
 const fetcher=vi.fn(async(_u:URL)=>json([
  {videoID:'other000000',segments:[{category:'sponsor',actionType:'skip',segment:[1,2],UUID:'x'}]},
  {videoID:id,segments:[
   {category:'sponsor',actionType:'skip',segment:[30,62.5],UUID:'a'},
   {category:'intro',actionType:'skip',segment:[0,5],UUID:'b'},
   {category:'poi_highlight',actionType:'poi',segment:[90,90],UUID:'c'},
   {category:'sponsor',actionType:'skip',segment:[70,70.1],UUID:'d'}]}]));
 const sb=new SponsorBlock('https://sb.example',fetcher as any);
 expect(await sb.segments(id)).toEqual([{start:0,end:5,category:'intro'},{start:30,end:62.5,category:'sponsor'}]);
 const u=fetcher.mock.calls[0][0] as URL;
 expect(u.pathname).toBe('/api/skipSegments/'+prefix);
 expect(JSON.parse(u.searchParams.get('categories')!)).toContain('selfpromo');
 expect(u.href).not.toContain(id);
 await sb.segments(id);expect(fetcher).toHaveBeenCalledTimes(1);
});
it('treats unknown videos, outages and a disabled service as no segments',async()=>{
 expect(await new SponsorBlock('https://sb.example',(async()=>new Response('Not Found',{status:404})) as any).segments('abcdefghijk')).toEqual([]);
 expect(await new SponsorBlock('https://sb.example',(async()=>{throw new Error('down');}) as any).segments('abcdefghijk')).toEqual([]);
 const off=vi.fn();expect(await new SponsorBlock(null,off as any).segments('abcdefghijk')).toEqual([]);expect(off).not.toHaveBeenCalled();
});
it('segments route returns provider segments or an empty list',async()=>{
 const {app,cookies}=await loginApp();
 const r=await app.inject({url:'/api/p/fixture/segments/demo',cookies});
 expect(r.statusCode).toBe(200);expect(r.json()).toEqual({segments:[{start:2,end:4,category:'sponsor'}]});
 expect((await app.inject({url:'/api/p/fixture/segments/multi',cookies})).json()).toEqual({segments:[]});
 expect((await app.inject({url:'/api/p/fixture/segments/demo'})).statusCode).toBe(401);
});
