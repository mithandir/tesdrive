import {it,expect} from 'vitest';
import {toMediaItem,codecString,engineHint,toPlaybackInfo} from '../src/providers/jellyfin/mapping.js';
import movie from './fixtures/jellyfin/movie.json';
import episode from './fixtures/jellyfin/episode.json';
import series from './fixtures/jellyfin/series.json';
import season from './fixtures/jellyfin/season.json';
import collection from './fixtures/jellyfin/collection.json';
import avi from './fixtures/jellyfin/hevc-avi.json';
it('maps folders, episodes, thumbnails, progress and excludes non-video',()=>{
 expect(toMediaItem({Id:'f',Name:'Folder',IsFolder:true,ChildCount:2})).toMatchObject({kind:'folder',channelTitle:'2 items'});
 expect(toMediaItem({Id:'e',Name:'Pilot',Type:'Episode',MediaType:'Video',ParentIndexNumber:1,IndexNumber:2,SeriesName:'Show',SeriesId:'s',ImageTags:{Primary:'x'}})).toMatchObject({title:'S1E2 · Pilot',channelTitle:'Show',channelId:'s',thumbnail:'/api/p/jellyfin/image/e?type=Primary&w=640'});
 expect(toMediaItem(movie)).toMatchObject({channelTitle:'2024',duration:12,progress:.25,thumbnail:'/api/p/jellyfin/image/movie?type=Backdrop&w=640'});
 expect(toMediaItem({MediaType:'Audio'})).toBeNull();
});
it('maps codecs, engine fallback, track choice and text subtitles only',()=>{
 expect(codecString({Codec:'h264',Profile:'Main',Level:41})).toBe('avc1.4d0029');
 expect(codecString({Codec:'h264'})).toBe('avc1.640028');
 expect(codecString({Codec:'hevc'})).toBe('hvc1.1.6.L120.90');
 expect(engineHint({Container:'avi'},{Codec:'hevc'})).toBe('mpeg1');
 expect(engineHint({Container:'mkv,webm'},{Codec:'vp9'})).toBeUndefined();
 expect(toPlaybackInfo(movie,{audioTrack:2})).toMatchObject({audioTrack:2,audioSeek:'restart',resumePosition:5,subtitles:[{index:3}]});
 expect(toPlaybackInfo(movie,{audioTrack:9}).audioTrack).toBe(1);
 expect(()=>toPlaybackInfo({...movie,MediaSources:[]})).toThrow();
});

it('maps realistic optional folder DTOs and unsupported containers',()=>{
 for(const item of [series,season,collection])expect(toMediaItem(item)?.kind).toBe('folder');
 expect(toMediaItem(episode)?.title).toBe('S1E2 · Pilot');
 expect(toPlaybackInfo(avi).engineHint).toBe('mpeg1');
});
