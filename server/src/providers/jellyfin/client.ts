import {randomUUID} from 'node:crypto';
import {TokenStore} from '../../store.js';
import {AppError} from '../../errors.js';
export interface Credentials {url:string;userId:string;token:string;deviceId:string;userName:string;serverName?:string}
export function authorization(c:{deviceId:string;token?:string}) {
 if(/[\r\n"\\]/.test(c.deviceId+(c.token??''))) throw new AppError('upstream_error','Invalid Jellyfin credentials');
 return 'MediaBrowser Client="tes-drive", Device="Tesla", DeviceId="'+c.deviceId+'", Version="1.0.0"'+(c.token?', Token="'+c.token+'"':'');
}
export class JellyfinClient {
 constructor(private store:TokenStore,private fetchImpl:typeof fetch=fetch){}
 async credentials() {
  const c=await this.store.get<Credentials>('jellyfin');
  if(!c) throw new AppError('not_connected','Connect Jellyfin');
  return c;
 }
 async request(path:string,options:{method?:string;query?:Record<string,unknown>;body?:unknown}={},credentials?:Credentials):Promise<any> {
  const c=credentials??await this.credentials();
  const url=new URL(c.url+path);
  for(const [k,v] of Object.entries(options.query??{})) if(v!=null)url.searchParams.set(k,String(v));
  try {
   const res=await this.fetchImpl(url,{method:options.method??'GET',headers:{Authorization:authorization(c),'Content-Type':'application/json'},
    body:options.body===undefined?undefined:JSON.stringify(options.body),signal:AbortSignal.timeout(10000),redirect:'error'});
   if(res.status===401) {
    await res.body?.cancel();
    if(credentials) throw new AppError('bad_request','Jellyfin login failed: invalid credentials',422);
    await this.store.delete('jellyfin');
    throw new AppError('not_connected','Reconnect Jellyfin');
   }
   if(!res.ok) {await res.body?.cancel();throw new AppError('upstream_error','Jellyfin request failed');}
   const text=await res.text();
   return text?JSON.parse(text):undefined;
  }catch(e){if(e instanceof AppError)throw e;throw new AppError('upstream_error','Jellyfin unavailable');}
 }
 async login(raw:string,username:string,password:string) {
  let url:URL;
  try {url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error();}
  catch{throw new AppError('bad_request','Invalid Jellyfin server URL');}
  const old=await this.store.get<Credentials>('jellyfin');
  const c:Credentials={url:url.href.replace(/\/+$/,''),deviceId:old?.deviceId??randomUUID(),token:'',userId:'',userName:username};
  const data=await this.request('/Users/AuthenticateByName',{method:'POST',body:{Username:username,Pw:password}},c);
  if(typeof data?.AccessToken!=='string'||typeof data?.User?.Id!=='string')throw new AppError('upstream_error','Invalid Jellyfin login response');
  c.token=data.AccessToken;c.userId=data.User.Id;c.userName=data.User.Name??username;
  authorization(c);
  try{c.serverName=(await this.request('/System/Info/Public',{},c))?.ServerName;}catch{}
  await this.store.set('jellyfin',c);
 }
 async disconnect() {
  try{await this.request('/Sessions/Logout',{method:'POST'});}catch{}
  await this.store.delete('jellyfin');
 }
 async status() {
  const c=await this.store.get<Credentials>('jellyfin');
  return {id:'jellyfin',name:'Jellyfin',connected:!!c,loginForm:true,...(c?{account:c.userName+' @ '+(c.serverName||new URL(c.url).host)}:{})};
 }
}
