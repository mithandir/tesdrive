import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {JellyfinProvider} from '../src/providers/jellyfin/index.js';
import {TokenStore} from '../src/store.js';
import {config} from './helpers.js';
it('authenticates, browses, resolves, reports and clears credentials on 401',async()=>{
 const seen:{path:string;query:URLSearchParams;body:any;auth:string}[]=[];
 let unauthorized=false;
 const item={Id:'m',Name:'Movie',MediaType:'Video',MediaSources:[{Id:'ms',Container:'mkv',Size:123,MediaStreams:[{Type:'Video',Codec:'h264',Height:360,Width:640},{Type:'Audio',Index:1},{Type:'Audio',Index:2,IsDefault:true},{Type:'Subtitle',Index:3,IsTextSubtitleStream:true}]}]};
 const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const u=new URL(req.url!,'http://x');
  seen.push({path:u.pathname,query:u.searchParams,body:body?JSON.parse(body):null,auth:req.headers.authorization??''});
  if(unauthorized){res.writeHead(401).end();return;}
  res.setHeader('Content-Type','application/json');
  const data=u.pathname==='/Users/AuthenticateByName'?{User:{Id:'u',Name:'Alice'},AccessToken:'SECRET'}:
   u.pathname==='/System/Info/Public'?{ServerName:'Home'}:
   u.pathname==='/Items/m'?item:
   u.pathname==='/Items/f'?{Name:'Folder'}:
   u.pathname==='/Items/Latest'?[item]:
   u.pathname==='/UserViews'?{Items:[{Id:'f',Name:'Movies',CollectionType:'movies'},{Id:'music',CollectionType:'music'}]}:
   {Items:[item],TotalRecordCount:61};
  res.end(JSON.stringify(data));
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+(server.address() as any).port;
 const c=config(),store=new TokenStore(c.dataDir,c.secret),p=new JellyfinProvider(store);
 try{
 await p.login(url+'/', 'Alice','PASSWORD');
 expect(await p.status()).toMatchObject({connected:true,loginForm:true,account:'Alice @ Home'});
 expect(JSON.stringify(await store.get('jellyfin'))).not.toContain('PASSWORD');
 expect((await p.feed()).items).toHaveLength(1);
 expect((await p.subscriptions()).items).toHaveLength(1);
 expect(await p.channel('f')).toMatchObject({title:'Folder',nextPageToken:'1'});
 await p.search('movie','40');
 expect(seen.at(-1)?.query.get('startIndex')).toBe('40');
 expect(await p.resolve('m',undefined,1)).toMatchObject({audioTrack:1,subtitles:[{index:3}]});
 expect((await p.upstream('m','video')).url).toBe(url+'/Videos/m/stream?static=true&mediaSourceId=ms');
 expect((await p.subtitle('m',3)).url).toBe(url+'/Videos/m/ms/Subtitles/3/0/Stream.vtt');
 for(const event of ['start','progress','pause','stop'] as const) await p.reportProgress('m',{event,position:1.5});
 expect(seen.slice(-4).map(s=>s.path)).toEqual(['/Sessions/Playing','/Sessions/Playing/Progress','/Sessions/Playing/Progress','/Sessions/Playing/Stopped']);
 expect(seen.at(-1)?.body.PositionTicks).toBe(15000000);
 expect(seen[0].auth).toMatch(/^MediaBrowser Client="tes-drive", Device="Tesla", DeviceId="[^"]+", Version="1.0.0"$/);
 expect(seen.at(-1)?.auth).toContain('Token="SECRET"');
 unauthorized=true;
 await expect(p.search('x')).rejects.toMatchObject({code:'not_connected'});
 expect(await store.get('jellyfin')).toBeNull();
 await expect(p.resolve('m')).rejects.toMatchObject({code:'not_connected'});
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
import {buildApp} from '../src/index.js';
it('login routes validate URLs, isolate failed login from PIN auth, and sanitize network errors',async()=>{
 let bad=true;
 const server=createServer((_req,res)=>{if(bad){res.writeHead(401).end('SECRET');return;}res.setHeader('content-type','application/json');res.end(JSON.stringify({User:{Id:'u',Name:'Alice'},AccessToken:'SECRET'}));});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+(server.address() as any).port;
 const app=await buildApp(config());
 try{
 const login=await app.inject({method:'POST',url:'/api/auth/login',payload:{pin:'2468'}});
 const cookies={td_session:login.cookies[0].value};
 const connect=(u:string)=>app.inject({method:'POST',url:'/api/jellyfin/login',cookies,payload:{url:u,username:'Alice',password:'PASSWORD'}});
 for(const u of ['not-url','file:///tmp','http://user:pass@x/']) expect((await connect(u)).statusCode).toBe(400);
 const failure=await connect(url);expect(failure.statusCode).toBe(422);expect(failure.json()).toEqual({code:'bad_request',error:'Jellyfin login failed: invalid credentials'});
 expect((await app.inject({url:'/api/auth/status',cookies})).json().authenticated).toBe(true);
 expect((await connect('http://127.0.0.1:1')).statusCode).toBe(502);
 bad=false;expect((await connect(url)).statusCode).toBe(204);
 const status=await app.inject({url:'/api/providers',cookies});expect(status.body).not.toMatch(/SECRET|PASSWORD/);
 expect((await app.inject({method:'POST',url:'/api/jellyfin/disconnect',cookies})).statusCode).toBe(204);
 expect((await app.inject({url:'/api/p/jellyfin/feed',cookies})).statusCode).toBe(409);
 }finally{await app.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
it('skips failing feed sections, fails closed on lost auth, caches items and uses PlaybackInfo fallback',async()=>{
 const movie=(await import('./fixtures/jellyfin/movie.json')).default;
 let mode='partial',itemCalls=0,playbackCalls=0;
 const c=config(),store=new TokenStore(c.dataDir,c.secret);
 await store.set('jellyfin',{url:'http://private',userId:'u',token:'secret',deviceId:'device',userName:'Alice'});
 const warnings:string[]=[];
 const fetcher=async(input:any)=>{
  const path=new URL(String(input)).pathname;
  if(path==='/Items/movie'){itemCalls++;return Response.json({...movie,MediaSources:undefined});}
  if(path.endsWith('/PlaybackInfo')){playbackCalls++;return Response.json({MediaSources:movie.MediaSources});}
  if(mode==='unauthorized'&&path==='/UserItems/Resume')return new Response('',{status:401});
  if(mode==='all'||path==='/Shows/NextUp')return new Response('private details',{status:500});
  return Response.json(path==='/Items/Latest'?[movie]:{Items:[movie]});
 };
 const p=new JellyfinProvider(store,fetcher as typeof fetch,()=>warnings.push('failed'));
 expect((await p.feed()).items).toHaveLength(1);expect(warnings).toHaveLength(1);
 await p.resolve('movie');await p.upstream('movie','audio');await p.subtitle('movie',3);
 expect(itemCalls).toBe(1);expect(playbackCalls).toBe(1);
 p.invalidate('movie');await p.resolve('movie');expect(itemCalls).toBe(2);
 mode='all';await expect(p.feed()).rejects.toMatchObject({code:'upstream_error'});
 mode='unauthorized';await expect(p.feed()).rejects.toMatchObject({code:'not_connected'});
 expect(await store.get('jellyfin')).toBeNull();
});
it('sorts every view by newest added content first',async()=>{
 const seen:URL[]=[];
 const none='0001-01-01T00:00:00.0000000Z';
 const v=(Id:string,DateCreated:string,DateLastMediaAdded?:string)=>({Id,Name:Id,Type:DateLastMediaAdded?'Series':'Movie',MediaType:DateLastMediaAdded?undefined:'Video',IsFolder:!!DateLastMediaAdded,DateCreated,DateLastMediaAdded});
 const folder=(Id:string,Type:string)=>({Id,Name:Id,Type,IsFolder:true,DateCreated:'2030-01-01T00:00:00Z',DateLastMediaAdded:none});
 // newest video inside each untracked folder (libraries a/b, seasons s1/s2)
 const latest:Record<string,string>={a:'2024-01-01T00:00:00Z',b:'2026-01-01T00:00:00Z',s1:'2023-01-01T00:00:00Z',s2:'2025-06-01T00:00:00Z'};
 const server=createServer((req,res)=>{
  const u=new URL(req.url!,'http://x'),q=u.searchParams;seen.push(u);
  res.setHeader('Content-Type','application/json');
  const data=u.pathname==='/Users/AuthenticateByName'?{User:{Id:'u',Name:'Alice'},AccessToken:'T'}:
   u.pathname==='/System/Info/Public'?{ServerName:'Home'}:
   u.pathname==='/UserItems/Resume'?{Items:[v('old','2024-01-01T00:00:00Z')]}:
   u.pathname==='/Shows/NextUp'?{Items:[v('mid','2025-01-01T00:00:00Z')]}:
   u.pathname==='/Items/Latest'?[v('series','2020-01-01T00:00:00Z','2026-01-01T00:00:00Z')]:
   u.pathname==='/UserViews'?{Items:[{...folder('a','CollectionFolder'),CollectionType:'movies'},{...folder('b','CollectionFolder'),CollectionType:'tvshows'}]}:
   u.pathname==='/Items'&&q.get('limit')==='1'?{Items:latest[q.get('parentId')!]?[{Id:'x',DateCreated:latest[q.get('parentId')!]}]:[]}:
   u.pathname==='/Items'&&q.get('parentId')==='show'?{Items:[folder('s1','Season'),folder('s2','Season')],TotalRecordCount:2}:
   u.pathname==='/Items'&&q.get('searchTerm')?{Items:[v('ep-old','2022-01-01T00:00:00Z'),v('show','2020-01-01T00:00:00Z','2025-01-01T00:00:00Z'),v('ep-new','2026-01-01T00:00:00Z')],TotalRecordCount:3}:
   u.pathname.startsWith('/Items/')?{Name:'Show'}:
   {Items:[],TotalRecordCount:0};
  res.end(JSON.stringify(data));
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+(server.address() as any).port;
 const c=config(),p=new JellyfinProvider(new TokenStore(c.dataDir,c.secret));
 try{
  await p.login(url,'Alice','x');
  expect((await p.feed()).items.map(i=>i.id)).toEqual(['series','mid','old']);
  expect((await p.subscriptions()).items.map(i=>i.id)).toEqual(['b','a']);
  expect((await p.channel('show')).items.map(i=>i.id)).toEqual(['s2','s1']);
  const q=seen.find(u=>u.searchParams.get('parentId')==='show'&&u.searchParams.get('limit')==='60')!.searchParams;
  expect([q.get('sortBy'),q.get('sortOrder')]).toEqual(['DateLastContentAdded,DateCreated,SortName','Descending']);
  expect(q.get('fields')).toContain('DateLastMediaAdded');
  expect((await p.search('q')).items.map(i=>i.id)).toEqual(['ep-new','show','ep-old']);
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
