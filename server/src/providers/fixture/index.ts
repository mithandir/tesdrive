import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Provider, PlaybackInfo, ProgressEvent } from "../types.js";
import { AppError } from "../../errors.js";
const DEMO = {
  id: "demo",
  title: "Demo test pattern",
  channelTitle: "Fixtures",
  channelId: "fx",
  duration: 10,
};
const MULTI = {id:'multi',title:'Multi-track MKV',duration:12};
const FOLDER = {id:'fx-folder',title:'Fixture folder',kind:'folder' as const};
export class FixtureProvider implements Provider {
  id = "fixture";
  name = "Fixture";
  progress: (ProgressEvent & {id:string})[] = [];
  audioMode(id:string): 'proxy'|'transcode' { return id==='multi'?'transcode':'proxy'; }
  async segments(id:string) { return id === 'demo' ? [{start:2,end:4,category:'sponsor'}] : []; }
  async reportProgress(id:string, ev:ProgressEvent) { this.progress.push({id,...ev}); }
  async subtitle(id:string,index:number) {
    if(id!=='multi'||index!==3) throw new AppError('not_found','Unknown subtitle');
    return {url:pathToFileURL(join(this.fixturesDir,'demo.vtt')).href,headers:{}};
  }
  constructor(private fixturesDir: string) {}
  async status() {
    return { id: this.id, name: this.name, connected: true };
  }
  async feed() {
    return { items: [DEMO, MULTI, FOLDER] };
  }
  async search() {
    return this.feed();
  }
  async channel(id?:string) {
    if(id===FOLDER.id) return {title:FOLDER.title,items:[MULTI]};
    return this.feed();
  }
  async subscriptions() {
    return { items: [{ id: "fx", title: "Fixtures" }] };
  }
  async resolve(id: string, _q?:number, audio?:number): Promise<PlaybackInfo> {
    this.check(id);
    if(id==='multi') return {
      ...MULTI,provider:this.id,width:640,height:360,quality:360,qualities:[360],
      videoUrl:'/api/p/fixture/media/multi/video',
      audioUrl:'/api/p/fixture/media/multi/audio?track='+(audio===2?2:1),
      audioTrack:audio===2?2:1,audioSeek:'restart',
      audioTracks:[{index:1,label:'English',language:'eng',default:true},{index:2,label:'Deutsch',language:'ger'}],
      subtitles:[{index:3,label:'English',language:'eng',url:'/api/p/fixture/subtitles/multi/3'}],
      videoCodec:'avc1.4d401e',audioMime:'audio/mpeg'
    };
    return {
      ...DEMO,
      provider: this.id,
      width: 640,
      height: 360,
      quality: 360,
      qualities: [360],
      videoUrl: "/api/p/fixture/media/demo/video?q=360",
      audioUrl: "/api/p/fixture/media/demo/audio",
      videoCodec: "avc1.4d401e",
      audioMime: "audio/mp4",
    };
  }
  private check(id: string) {
    if (id !== "demo" && id !== "multi") throw new AppError("not_found", "Unknown fixture");
  }
  async upstream(id: string, kind: "video" | "audio") {
    this.check(id);
    return {
      url: pathToFileURL(
        join(
          this.fixturesDir,
          id === "multi" ? "demo-multi.mkv" : kind === "video" ? "demo-video.mp4" : "demo-audio.m4a",
        ),
      ).href,
      headers: {},
    };
  }
}
