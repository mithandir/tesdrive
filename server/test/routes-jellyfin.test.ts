import { it, expect } from "vitest";
import { loginApp } from "./helpers.js";
it("validates new queries and provides optional-route fallbacks", async () => {
 const {app,cookies}=await loginApp();
 try {
 for(const suffix of ['audio=-1','audio=1.2','audio=','audio=x'])
 expect((await app.inject({url:'/api/p/fixture/resolve/demo?'+suffix,cookies})).statusCode).toBe(400);
 expect((await app.inject({url:'/api/p/fixture/image/demo',cookies})).statusCode).toBe(404);
 expect((await app.inject({method:'POST',url:'/api/p/youtube/progress',cookies,payload:{id:'x',position:1,event:'pause'}})).statusCode).toBe(204);
 expect((await app.inject({method:'POST',url:'/api/p/fixture/progress',cookies,payload:{id:'x',position:-1,event:'pause'}})).statusCode).toBe(400);
 } finally {await app.close();}
});
it('offers the multi-track fixture, folders, subtitles and progress recorder',async()=>{
 const {app,cookies}=await loginApp();
 try {
 const get=async(url:string)=>(await app.inject({url,cookies}));
 expect((await get('/api/p/fixture/feed')).json().items).toHaveLength(3);
 expect((await get('/api/p/fixture/channel/fx-folder')).json()).toMatchObject({title:'Fixture folder',items:[{id:'multi'}]});
 expect((await get('/api/p/fixture/resolve/multi?audio=2')).json()).toMatchObject({audioTrack:2,audioSeek:'restart'});
 expect((await get('/api/p/fixture/subtitles/multi/3')).body).toContain('Hello subtitle');
 await app.inject({method:'POST',url:'/api/p/fixture/progress',cookies,payload:{id:'multi',event:'stop',position:5}});
 expect((await get('/api/p/fixture/debug/progress')).json()).toContainEqual({id:'multi',event:'stop',position:5});
 }finally{await app.close();}
});
import {buildApp} from '../src/index.js';
import {config} from './helpers.js';
import {ProviderRegistry} from '../src/providers/registry.js';
import {FixtureProvider} from '../src/providers/fixture/index.js';
import {createServer} from 'node:http';
it('proxies protected images and VTT, validates inputs and returns sanitized upstream failures',async()=>{
 let status=200;
 const upstream=createServer((req,res)=>{
  expect(req.headers.authorization).toBe('private-token');
  res.writeHead(status,{'content-type':'image/png'});
  res.end(status===200?'image-bytes':'private upstream error');
 });
 await new Promise<void>(r=>upstream.listen(0,'127.0.0.1',r));
 const c=config(),registry=new ProviderRegistry(),p=new FixtureProvider(c.fixturesDir);
 p.id='remote';
 (p as any).image=async()=>({url:'http://127.0.0.1:'+(upstream.address() as any).port,headers:{Authorization:'private-token'}});
 registry.add(p);
 const app=await buildApp(c,{registry});
 try{
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{pin:'2468'}});
 const cookies={td_session:login.cookies[0].value};
 expect((await app.inject('/api/p/remote/image/id')).statusCode).toBe(401);
 for(const query of ['type=Other','w=63','w=1921','w=640.5']){
  expect((await app.inject({url:'/api/p/remote/image/id?'+query,cookies})).statusCode).toBe(400);
 }
 const r=await app.inject({url:'/api/p/remote/image/id?type=Backdrop&w=640',cookies});
 expect(r.statusCode).toBe(200);expect(r.headers['content-type']).toBe('image/png');expect(r.headers['cache-control']).toBe('private, max-age=86400');expect(r.body).toBe('image-bytes');
 status=404;expect((await app.inject({url:'/api/p/remote/image/id',cookies})).json().code).toBe('not_found');
 status=500;const bad=await app.inject({url:'/api/p/remote/image/id',cookies});expect(bad.statusCode).toBe(502);expect(bad.body).not.toContain('private');
 const vtt=await app.inject({url:'/api/p/fixture/subtitles/multi/3',cookies});expect(vtt.headers['content-type']).toBe('text/vtt; charset=utf-8');
 expect((await app.inject({url:'/api/p/fixture/subtitles/multi/-1',cookies})).statusCode).toBe(400);
 expect((await app.inject({url:'/api/p/fixture/subtitles/multi/4',cookies})).statusCode).toBe(404);
 }finally{await app.close();upstream.closeAllConnections();await new Promise<void>(r=>upstream.close(()=>r()));}
});
