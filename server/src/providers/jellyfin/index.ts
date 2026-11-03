import type {FastifyInstance} from 'fastify';
import type {Provider,ProgressEvent,Page,MediaItem} from '../types.js';
import {TokenStore} from '../../store.js';
import {AppError} from '../../errors.js';
import {JellyfinClient,authorization} from './client.js';
import {toMediaItem,toChannel,toPlaybackInfo,type Item} from './mapping.js';
const fields='PrimaryImageAspectRatio,UserData,RunTimeTicks,ProductionYear,PremiereDate,DateCreated,SeriesName,ParentIndexNumber,IndexNumber,ImageTags,BackdropImageTags,SeriesId,ChildCount';
const encoded=encodeURIComponent;
function offset(token?:string) {
 if(token!==undefined&&!/^\d+$/.test(token))throw new AppError('bad_request','Invalid page token');
 const n=Number(token??0);if(!Number.isSafeInteger(n))throw new AppError('bad_request','Invalid page token');return n;
}
export class JellyfinProvider implements Provider {
 id='jellyfin';name='Jellyfin';audioMode='transcode' as const;
 private client:JellyfinClient;
 private cache=new Map<string,{at:number;item:Item;identity:string}>();
 constructor(store:TokenStore,fetchImpl:typeof fetch=fetch,private warn:()=>void=()=>{}) {this.client=new JellyfinClient(store,fetchImpl);}
 status(){return this.client.status();}
 async login(url:string,username:string,password:string){await this.client.login(url,username,password);this.cache.clear();}
 async disconnect(){this.cache.clear();await this.client.disconnect();}
 private async get(path:string,query:Record<string,unknown>={}) {
  const c=await this.client.credentials();
  return this.client.request(path,{query:{userId:c.userId,enableImages:true,fields,...query}});
 }
 async feed():Promise<Page<MediaItem>> {
  const results=await Promise.allSettled([
   this.get('/UserItems/Resume',{limit:12,mediaTypes:'Video'}),
   this.get('/Shows/NextUp',{limit:12}),
   this.get('/Items/Latest',{limit:24,includeItemTypes:'Movie,Episode,Video'})
  ]);
  const denied=results.find(r=>r.status==='rejected'&&r.reason instanceof AppError&&r.reason.code==='not_connected');
  if(denied?.status==='rejected')throw denied.reason;
  const items=new Map<string,MediaItem>();
  for(const r of results) {
   if(r.status==='rejected'){this.warn();continue;}
   for(const item of (Array.isArray(r.value)?r.value:r.value?.Items??[])){
    const mapped=toMediaItem(item);if(mapped&&!items.has(mapped.id))items.set(mapped.id,mapped);
   }
  }
  if(results.every(r=>r.status==='rejected'))throw new AppError('upstream_error','Jellyfin home unavailable');
  return {items:[...items.values()]};
 }
 async subscriptions() {
  const data=await this.get('/UserViews');
  return {items:(data.Items??[]).filter((i:Item)=>i.CollectionType==null||['movies','tvshows','homevideos','musicvideos','boxsets','mixed'].includes(i.CollectionType)).map(toChannel)};
 }
 private page(data:any,start:number):Page<MediaItem> {
  const raw:Item[]=data.Items??[];
  return {items:raw.map(toMediaItem).filter((x):x is MediaItem=>x!==null),...(start+raw.length<data.TotalRecordCount&&raw.length?{nextPageToken:String(start+raw.length)}:{})};
 }
 async channel(id:string,token?:string) {
  const start=offset(token);
  const [data,parent]=await Promise.all([this.get('/Items',{parentId:id,sortBy:'ParentIndexNumber,IndexNumber,SortName',sortOrder:'Ascending',startIndex:start,limit:60}),start===0?this.get('/Items/'+encoded(id)):undefined]);
  return {...this.page(data,start),...(parent?{title:parent.Name}:{})};
 }
 async search(q:string,token?:string) {
  const start=offset(token);
  return this.page(await this.get('/Items',{searchTerm:q,recursive:true,includeItemTypes:'Movie,Series,Episode,Video,MusicVideo',limit:40,startIndex:start}),start);
 }
 private async item(id:string):Promise<Item> {
  const c=await this.client.credentials(),identity=c.url+'|'+c.userId+'|'+c.token;
  const hit=this.cache.get(id);
  if(hit&&hit.identity===identity&&Date.now()-hit.at<60000)return hit.item;
  const item=await this.get('/Items/'+encoded(id));
  if(!item.MediaSources?.length) item.MediaSources=(await this.get('/Items/'+encoded(id)+'/PlaybackInfo'))?.MediaSources;
  if(this.cache.size>=200)this.cache.delete(this.cache.keys().next().value!);
  this.cache.set(id,{item,at:Date.now(),identity});return item;
 }
 async resolve(id:string,_q?:number,audioTrack?:number){return toPlaybackInfo(await this.item(id),{audioTrack});}
 private async source(id:string) {
  const item=await this.item(id),source=item.MediaSources?.[0];
  if(!source?.Id)throw new AppError('unsupported','No media source');
  return source;
 }
 private async upstreamUrl(path:string) {
  const c=await this.client.credentials();return {url:c.url+path,headers:{Authorization:authorization(c)}};
 }
 async upstream(id:string,_kind:'audio'|'video') {
  const source=await this.source(id);
  return {...await this.upstreamUrl('/Videos/'+encoded(id)+'/stream?static=true&mediaSourceId='+encoded(source.Id)),contentLength:source.Size};
 }
 image(id:string,type:'Primary'|'Backdrop'|'Thumb',width:number){return this.upstreamUrl('/Items/'+encoded(id)+'/Images/'+type+'?maxWidth='+width+'&quality=80');}
 async subtitle(id:string,index:number) {
  const source=await this.source(id);
  if(!source.MediaStreams?.some((s:Item)=>s.Type==='Subtitle'&&s.IsTextSubtitleStream&&s.Index===index))throw new AppError('not_found','Subtitle unavailable');
  return this.upstreamUrl('/Videos/'+encoded(id)+'/'+encoded(source.Id)+'/Subtitles/'+index+'/0/Stream.vtt');
 }
 async reportProgress(id:string,ev:ProgressEvent) {
  const source=await this.source(id);
  const path=ev.event==='start'?'/Sessions/Playing':ev.event==='stop'?'/Sessions/Playing/Stopped':'/Sessions/Playing/Progress';
  await this.client.request(path,{method:'POST',body:{ItemId:id,MediaSourceId:source.Id,PositionTicks:Math.round(ev.position*1e7),IsPaused:ev.event==='pause',PlayMethod:'DirectStream',CanSeek:true}});
 }
 invalidate(id:string){this.cache.delete(id);}
}
export function registerJellyfinRoutes(app:FastifyInstance,p:JellyfinProvider) {
 app.post<{Body:{url:string;username:string;password:string}}>('/api/jellyfin/login',{schema:{body:{type:'object',required:['url','username','password'],properties:{url:{type:'string',minLength:1,maxLength:2048},username:{type:'string',minLength:1,maxLength:200},password:{type:'string',maxLength:4096}}}}},async(req,reply)=>{
  await p.login(req.body.url,req.body.username,req.body.password);return reply.code(204).send();
 });
 app.post('/api/jellyfin/disconnect',async(_req,reply)=>{await p.disconnect();return reply.code(204).send();});
}
