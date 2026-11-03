import type {MediaItem, Channel, PlaybackInfo} from '../types.js';
import {AppError} from '../../errors.js';
// Jellyfin DTOs have optional fields depending on the endpoint and requested fields.
export type Item = Record<string, any>;
const imageUrl=(id:string,type:string)=>'/api/p/jellyfin/image/'+encodeURIComponent(id)+'?type='+type+'&w=640';
export function toMediaItem(item:Item):MediaItem|null {
 if(item.IsFolder!==true && item.MediaType!=='Video') return null;
 let type='Primary';
 if(['Movie','Series','BoxSet'].includes(item.Type))
  type=item.BackdropImageTags?.length?'Backdrop':item.ImageTags?.Thumb?'Thumb':'Primary';
 const episode=item.Type==='Episode', season=item.Type==='Season';
 const prefix=(item.ParentIndexNumber!=null?'S'+item.ParentIndexNumber:'')+(item.IndexNumber!=null?'E'+item.IndexNumber:'');
 return {
  id:item.Id,title:episode && prefix?prefix+' · '+(item.Name??''):item.Name??'',
  kind:item.IsFolder===true?'folder':'video',
  channelTitle:episode||season?item.SeriesName:['Movie','Series'].includes(item.Type)?(item.ProductionYear!=null?String(item.ProductionYear):undefined):item.IsFolder && item.ChildCount!=null?item.ChildCount+' items':undefined,
  channelId:episode||season?item.SeriesId:undefined,
  duration:item.RunTimeTicks!=null?Math.round(item.RunTimeTicks/1e7):undefined,
  publishedAt:item.PremiereDate??item.DateCreated,
  progress:item.UserData?.PlayedPercentage!=null?Math.max(0,Math.min(1,item.UserData.PlayedPercentage/100)):item.UserData?.Played?1:undefined,
  thumbnail:imageUrl(item.Id,type)
 };
}
export function toChannel(item:Item):Channel {return {id:item.Id,title:item.Name??'',thumbnail:imageUrl(item.Id,'Primary')};}
export function codecString(stream:Item):string {
 switch(stream.Codec) {
  case 'h264': return 'avc1.'+({High:'64',Main:'4d',Baseline:'42','Constrained Baseline':'42'}[stream.Profile as string]??'64')+'00'+Number(stream.Level??40).toString(16).padStart(2,'0');
  case 'hevc': return 'hvc1.1.6.L'+(stream.Level||120)+'.90';
  case 'vp9': return 'vp09.00.40.08';
  case 'av1': return 'av01.0.08M.08';
  default:return stream.Codec??'unknown';
 }
}
export function engineHint(source:Item,video:Item):'mpeg1'|undefined {
 return !String(source.Container??'').split(',').some(c=>['mp4','m4v','mov','mkv','matroska','webm','ts','mpegts'].includes(c.trim().toLowerCase())) || !['h264','hevc','vp9','av1'].includes(video.Codec)?'mpeg1':undefined;
}
const track=(s:Item)=>({index:s.Index,label:s.DisplayTitle??s.Language??'Track '+s.Index,language:s.Language,default:s.IsDefault});
export function toPlaybackInfo(item:Item,{audioTrack}:{audioTrack?:number}={}):PlaybackInfo {
 const source=item.MediaSources?.[0], streams:Item[]=source?.MediaStreams??[];
 const video=streams.find(s=>s.Type==='Video'), audio=streams.filter(s=>s.Type==='Audio');
 if(item.MediaType!=='Video'||!video||!audio.length) throw new AppError('unsupported','No playable video and audio streams');
 const selected=audio.find(s=>s.Index===audioTrack)??audio.find(s=>s.IsDefault)??audio[0];
 const id=encodeURIComponent(item.Id), mapped=toMediaItem(item)!;
 return {
  provider:'jellyfin',id:item.Id,title:mapped.title,channelTitle:mapped.channelTitle,thumbnail:mapped.thumbnail,
  duration:(item.RunTimeTicks??source.RunTimeTicks??0)/1e7,width:video.Width??0,height:video.Height??0,quality:video.Height??0,qualities:[video.Height??0],
  videoUrl:'/api/p/jellyfin/media/'+id+'/video',audioUrl:'/api/p/jellyfin/media/'+id+'/audio?track='+selected.Index,
  videoCodec:codecString(video),audioMime:'audio/mpeg',audioSeek:'restart',
  audioTracks:audio.map(track),audioTrack:selected.Index,
  subtitles:streams.filter(s=>s.Type==='Subtitle'&&s.IsTextSubtitleStream).map(s=>({...track(s),forced:s.IsForced,url:'/api/p/jellyfin/subtitles/'+id+'/'+s.Index})),
  resumePosition:item.UserData?.PlaybackPositionTicks>0?item.UserData.PlaybackPositionTicks/1e7:undefined,
  engineHint:engineHint(source,video)
 };
}
