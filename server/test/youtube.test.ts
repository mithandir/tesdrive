import { it, expect, vi } from "vitest";
import { GoogleAuth, buildAuthUrl } from "../src/providers/youtube/oauth.js";
import { YouTubeApi, parseIsoDuration } from "../src/providers/youtube/api.js";
import { YouTubeProvider } from "../src/providers/youtube/index.js";
import { TokenStore } from "../src/store.js";
import { config } from "./helpers.js";
import { buildApp } from "../src/index.js";
import info from "./fixtures/ytdlp-video.json";
import { AppError } from "../src/errors.js";
const google = {
  clientId: "id",
  clientSecret: "secret",
  redirectUri: "http://localhost/api/youtube/oauth/callback",
};
const json = (x: unknown, status = 200) =>
  new Response(JSON.stringify(x), { status });
it("OAuth URL, exchange, cache, refresh and invalid grant", async () => {
  const c = config();
  const store = new TokenStore(c.dataDir, c.secret);
  const fetcher = vi.fn(async () =>
    json({
      access_token: "access",
      refresh_token: "refresh",
      expires_in: 3600,
    }),
  );
  const auth = new GoogleAuth(google, store, fetcher);
  const u = new URL(buildAuthUrl(google, "state"));
  expect(u.searchParams.get("scope")).toBe(
    "https://www.googleapis.com/auth/youtube.readonly",
  );
  expect(u.searchParams.get("access_type")).toBe("offline");
  expect(u.searchParams.get("prompt")).toBe("consent");
  expect(u.searchParams.get("state")).toBe("state");
  await expect(auth.getAccessToken()).rejects.toMatchObject({
    code: "not_connected",
  });
  await auth.exchangeCode("code");
  expect(await store.get("youtube")).toEqual({ refreshToken: "refresh" });
  expect(await auth.getAccessToken()).toBe("access");
  expect(fetcher).toHaveBeenCalledTimes(1);
  await auth.getAccessToken(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockImplementation(async () => json({ error: "invalid_grant" }, 400));
  await expect(auth.getAccessToken(true)).rejects.toMatchObject({
    code: "not_connected",
  });
  expect(await store.get("youtube")).toBeNull();
});
it("feed details, live filtering, sort and playback URLs", async () => {
  const c = config();
  const auth = {
    getAccessToken: async () => "x",
    isConnected: async () => true,
  } as GoogleAuth;
  const fetcher = vi.fn(async (input: unknown) => {
    const u = new URL(String(input));
    const p = u.pathname.split("/").pop();
    if (p === "subscriptions")
      return json({
        items: [
          { snippet: { title: "B", resourceId: { channelId: "UCbbb" } } },
          { snippet: { title: "A", resourceId: { channelId: "UCaaa" } } },
        ],
      });
    if (p === "playlistItems")
      return json({
        items: [
          {
            contentDetails: {
              videoId: u.searchParams.get("playlistId") === "UULFaaa" ? "a" : "b",
            },
          },
          { contentDetails: { videoId: "live" } },
        ],
      });
    return json({
      items: (u.searchParams.get("id") ?? "")
        .split(",")
        .map((id) => ({
          id,
          snippet: {
            title: id,
            publishedAt: id === "a" ? "2026-01-01" : "2026-02-01",
            liveBroadcastContent: id === "live" ? "live" : "none",
          },
          contentDetails: { duration: "PT3M32S" },
        })),
    });
  });
  const p = new YouTubeProvider(c, auth, new YouTubeApi(auth, fetcher), {
    info: async () => info,
    invalidate: () => {},
  } as any);
  const feed = await p.feed();
  expect(feed.items.map((x) => x.id)).toEqual(["b", "a"]);
  expect(feed.items[0].duration).toBe(212);
  expect(feed.nextPageToken).toBeUndefined();
  expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
  const playback = await p.resolve(info.id);
  expect(playback.videoUrl).toBe(
    "/api/p/youtube/media/abc123def45/video?q=720",
  );
  expect(playback.videoCodec).toBe("avc1.4d401f");
  expect((await p.upstream(info.id, "video")).headers).toEqual({
    "User-Agent": "UA-x",
  });
});
it("OAuth routes require session and signed matching state", async () => {
  const c = config({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" });
  const auth = new GoogleAuth(
    c.google!,
    new TokenStore(c.dataDir, c.secret),
    async () =>
      json({ access_token: "a", refresh_token: "r", expires_in: 3600 }),
  );
  const app = await buildApp(c, { auth });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { pin: "2468" },
    });
    const cookies = { td_session: login.cookies[0].value };
    const start = await app.inject({
      url: "/api/youtube/oauth/start",
      cookies,
    });
    expect(start.statusCode).toBe(302);
    const state = new URL(start.headers.location!).searchParams.get("state");
    const both = { ...cookies, td_oauth_state: start.cookies[0].value };
    expect(
      (
        await app.inject({
          url: `/api/youtube/oauth/callback?code=c&state=${state}`,
          cookies: both,
        })
      ).headers.location,
    ).toBe("/#/settings?yt=connected");
    expect(
      (
        await app.inject({
          url: "/api/youtube/oauth/callback?code=c&state=bad",
          cookies: both,
        })
      ).headers.location,
    ).toBe("/#/settings?yt=error");
  } finally {
    await app.close();
  }
});

it('refreshes access tokens inside the 60-second window', async () => {
 const c=config(); const store=new TokenStore(c.dataDir,c.secret);
 const fetcher=vi.fn(async()=>json({access_token:'a',refresh_token:'r',expires_in:3600}));
 const auth=new GoogleAuth(google,store,fetcher);
 vi.useFakeTimers(); try {
 await auth.exchangeCode('code'); vi.advanceTimersByTime(3539000);
 await auth.getAccessToken(); expect(fetcher).toHaveBeenCalledTimes(1);
 vi.advanceTimersByTime(2000); await auth.getAccessToken(); expect(fetcher).toHaveBeenCalledTimes(2);
 const body=String((fetcher.mock.calls as any)[1][1].body);
 expect(body).toContain('grant_type=refresh_token');
 } finally {vi.useRealTimers();}
});
it('pages a 35-item feed and caches its assembly', async () => {
 const c=config(); const auth={isConnected:async()=>true} as GoogleAuth;
 const api={subscriptionsAll:vi.fn(async()=>Array.from({length:7},(_,i)=>({id:`UC${i}`,title:String(i)}))),uploads:async(id:string)=>({items:Array.from({length:5},(_,i)=>({contentDetails:{videoId:`${id}-${i}`}}))}),videos:async(ids:string[])=>ids.map(id=>({id,title:id,publishedAt:'2026-01-01T00:00:00Z',live:false}))} as unknown as YouTubeApi;
 const p=new YouTubeProvider(c,auth,api,{} as any);
 const first=await p.feed();expect(first.items).toHaveLength(30);expect(first.nextPageToken).toBe('30');
 const second=await p.feed('30');expect(second.items).toHaveLength(5);expect(second.nextPageToken).toBeUndefined();expect(api.subscriptionsAll).toHaveBeenCalledTimes(1);
 await expect(p.feed('-1')).rejects.toMatchObject({code:'bad_request'});
});
it('Data API retries a 401 once with a forced token refresh', async()=>{
 const auth={getAccessToken:vi.fn(async(force:boolean)=>force?'new':'old')} as unknown as GoogleAuth;
 const fetcher=vi.fn().mockResolvedValueOnce(json({error:{message:'expired'}},401)).mockResolvedValueOnce(json({items:[]}));
 const api=new YouTubeApi(auth,fetcher);expect(await api.subscriptionsAll()).toEqual([]);expect(auth.getAccessToken).toHaveBeenNthCalledWith(2,true);
});
it('feed survives channels without an uploads playlist and other per-channel failures', async () => {
 const c=config(); const auth={isConnected:async()=>true,getAccessToken:async()=>'t'} as unknown as GoogleAuth;
 const fetcher=vi.fn(async(u:URL)=>{
  const p=u.pathname.split('/').pop(), pl=u.searchParams.get('playlistId');
  if(p==='subscriptions')return json({items:['UCok','UCempty','UCbroken'].map(id=>({snippet:{title:id,resourceId:{channelId:id}}}))});
  if(p==='playlistItems'&&pl?.endsWith('empty'))return json({error:{code:404,message:'The playlist identified with the request\'s <code>playlistId</code> parameter cannot be found.',errors:[{reason:'playlistNotFound'}]}},404);
  if(p==='playlistItems'&&pl?.endsWith('broken'))return json({error:{message:'Backend Error'}},500);
  if(p==='playlistItems')return json({items:[{contentDetails:{videoId:'v1'}}]});
  return json({items:[{id:'v1',snippet:{title:'V',publishedAt:'2026-01-01T00:00:00Z',liveBroadcastContent:'none'},contentDetails:{duration:'PT1M'}}]});
 });
 const warn=vi.fn();
 const p=new YouTubeProvider(c,auth,new YouTubeApi(auth,fetcher as any),{} as any,warn);
 expect((await p.feed()).items.map(x=>x.id)).toEqual(['v1']);
 expect(warn).toHaveBeenCalledTimes(1);
 expect((await p.channel('UCempty')).items).toEqual([]);
 const allBroken=new YouTubeProvider(c,auth,{subscriptionsAll:async()=>[{id:'UCx',title:'x'}],uploads:async()=>{throw new AppError('upstream_error','Backend Error');}} as any,{} as any);
 await expect(allBroken.feed()).rejects.toMatchObject({code:'upstream_error'});
});

it('filters Shorts from feed, channel and search', async () => {
 const c=config(); const auth={isConnected:async()=>true,getAccessToken:async()=>'t'} as unknown as GoogleAuth;
 const seen:string[]=[];
 const fetcher=vi.fn(async(input:unknown,init?:RequestInit)=>{
  const u=new URL(String(input)),p=u.pathname.split('/').pop()!,pl=u.searchParams.get('playlistId');seen.push(u.pathname+(pl?'?'+pl:''));
  if(u.pathname.startsWith('/shorts/')){
   expect(init).toMatchObject({method:'HEAD',redirect:'manual'});
   return new Response(null,{status:p.startsWith('short')?200:303});
  }
  if(p==='subscriptions')return json({items:['UClong','UConlyuu'].map(id=>({snippet:{title:id,resourceId:{channelId:id}}}))});
  if(p==='playlistItems'&&pl==='UULFonlyuu')return json({error:{errors:[{reason:'playlistNotFound'}]}},404);
  if(p==='playlistItems')return json({items:(pl==='UULFlong'?['long']:['short-uu','brief']).map(videoId=>({contentDetails:{videoId}}))});
  if(p==='search')return json({items:['short-s','long-s'].map(videoId=>({id:{videoId}}))});
  return json({items:(u.searchParams.get('id')??'').split(',').map(id=>({id,snippet:{title:id,publishedAt:'2026-01-01T00:00:00Z',liveBroadcastContent:'none'},contentDetails:{duration:id.startsWith('long')?'PT12M':'PT45S'}}))});
 });
 const p=new YouTubeProvider(c,auth,new YouTubeApi(auth,fetcher as any),{} as any);
 expect((await p.feed()).items.map(x=>x.id).sort()).toEqual(['brief','long']);
 expect(seen).toContain('/youtube/v3/playlistItems?UUonlyuu');
 expect(seen.filter(s=>s.startsWith('/shorts/long'))).toEqual([]); // long videos are never checked
 expect((await p.channel('UConlyuu')).items.map(x=>x.id)).toEqual(['brief']);
 expect((await p.search('q')).items.map(x=>x.id)).toEqual(['long-s']);
});
it('serves channel avatars through the image route', async () => {
 const c=config(); const auth={isConnected:async()=>true,getAccessToken:async()=>'t'} as unknown as GoogleAuth;
 const id='UC'+'a'.repeat(22), other='UC'+'b'.repeat(22), evil='UC'+'c'.repeat(22);
 const fetcher=vi.fn(async(input:unknown)=>{
  const u=new URL(String(input)),p=u.pathname.split('/').pop();
  if(p==='subscriptions')return json({items:[{snippet:{title:'A',resourceId:{channelId:id},thumbnails:{default:{url:'https://yt3.ggpht.com/ytc/abc=s88-c-k-c0x00ffffff-no-rj'}}}}]});
  if(p==='channels')return json({items:u.searchParams.get('id')===other?[{snippet:{thumbnails:{medium:{url:'https://yt3.googleusercontent.com/xyz=s240-c-k-no-rj'}}}}]:[{snippet:{thumbnails:{default:{url:'https://evil.example/x.jpg'}}}}]});
  return json({items:[]});
 });
 const p=new YouTubeProvider(c,auth,new YouTubeApi(auth,fetcher as any),{} as any);
 expect((await p.subscriptions()).items[0].thumbnail).toBe(`/api/p/youtube/image/${id}?w=240`);
 expect((await p.image(id,'Primary',240)).url).toBe('https://yt3.ggpht.com/ytc/abc=s240-c-k-c0x00ffffff-no-rj');
 expect(fetcher.mock.calls.filter(([u])=>String(u).includes('/channels'))).toHaveLength(0);
 expect((await p.image(other,'Primary',240)).url).toBe('https://yt3.googleusercontent.com/xyz=s240-c-k-no-rj');
 await expect(p.image(evil,'Primary',240)).rejects.toMatchObject({code:'not_found'});
 await expect(p.image('../x','Primary',240)).rejects.toMatchObject({code:'bad_request'});
});
it('orders subscriptions by newest upload, reusing the feed data', async () => {
 const c=config(); const auth={isConnected:async()=>true} as GoogleAuth;
 const subs=[{id:'UCa',title:'Alpha'},{id:'UCb',title:'Beta'},{id:'UCc',title:'Gamma'},{id:'UCd',title:'Delta'}];
 const dates:Record<string,string>={UCa:'2026-01-01T00:00:00Z',UCb:'2026-03-01T00:00:00Z',UCc:'2026-02-01T00:00:00Z'};
 const api={
  subscriptionsAll:vi.fn(async()=>subs),
  uploads:vi.fn(async(id:string)=>({items:dates[id]?[{contentDetails:{videoId:id+'-v'}}]:[]})),
  videos:async(ids:string[])=>ids.map(id=>({id,title:id,publishedAt:dates[id.slice(0,3)],duration:600,live:false})),
 } as unknown as YouTubeApi;
 const p=new YouTubeProvider(c,auth,api,{} as any);
 expect((await p.subscriptions()).items.map(x=>x.title)).toEqual(['Beta','Gamma','Alpha','Delta']);
 await p.feed();
 expect(api.uploads).toHaveBeenCalledTimes(4); // feed reused the cached assembly
 const failing=new YouTubeProvider(c,auth,{...api,uploads:async()=>{throw new AppError('upstream_error','quota');}} as any,{} as any);
 expect((await failing.subscriptions()).items.map(x=>x.title)).toEqual(['Alpha','Beta','Delta','Gamma']);
});
