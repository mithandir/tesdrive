export interface MediaItem {
  id: string;
  title: string;
  channelTitle?: string;
  channelId?: string;
  thumbnail?: string;
  duration?: number /*sec*/;
  publishedAt?: string /*ISO*/;
  live?: boolean;
  kind?: 'video' | 'folder';
  progress?: number;
}
export interface Channel {
  id: string;
  title: string;
  thumbnail?: string;
}
export interface Page<T> {
  items: T[];
  nextPageToken?: string;
  title?: string;
}

export interface AudioTrack { index: number; label: string; language?: string; default?: boolean; }
export interface SubtitleTrack extends AudioTrack { forced?: boolean; url: string; }
export type Upstream = { url: string; headers: Record<string, string>; contentLength?: number };
export type ProgressEvent = { event: 'start' | 'progress' | 'pause' | 'stop'; position: number };
export interface PlaybackInfo {
  audioSeek?: 'range' | 'restart';
  audioTracks?: AudioTrack[];
  audioTrack?: number;
  subtitles?: SubtitleTrack[];
  resumePosition?: number;
  engineHint?: 'mpeg1';
  provider: string;
  id: string;
  title: string;
  channelTitle?: string;
  duration: number;
  width: number;
  height: number;
  quality: number; // selected height
  qualities: number[]; // available heights, ascending
  videoUrl: string; // same-origin, e.g. /api/p/youtube/media/<id>/video?q=720
  audioUrl: string; // same-origin, e.g. /api/p/youtube/media/<id>/audio
  videoCodec: string; // e.g. "avc1.4d401f"
  audioMime: string; // e.g. "audio/mp4"
  thumbnail?: string;
}

export interface ProviderStatus {
  id: string;
  name: string;
  connected: boolean;
  account?: string;
  loginForm?: boolean;
  connectUrl?: string;
  error?: string;
}

export interface SkipSegment {
  start: number;
  end: number;
  category: string;
}

export interface Provider {
  id: string;
  name: string;
  status(): Promise<ProviderStatus>;
  feed(pageToken?: string): Promise<Page<MediaItem>>;
  subscriptions(pageToken?: string): Promise<Page<Channel>>;
  channel(channelId: string, pageToken?: string): Promise<Page<MediaItem>>;
  search(q: string, pageToken?: string): Promise<Page<MediaItem>>;
  resolve(id: string, quality?: number, audioTrack?: number): Promise<PlaybackInfo>;
  audioMode?: 'proxy' | 'transcode' | ((id: string) => 'proxy' | 'transcode');
  image?(id: string, type: 'Primary' | 'Backdrop' | 'Thumb', width: number): Promise<Upstream>;
  subtitle?(id: string, index: number): Promise<Upstream>;
  reportProgress?(id: string, ev: ProgressEvent): Promise<void>;
  // Parts of the video to skip automatically (e.g. SponsorBlock sponsor segments).
  segments?(id: string): Promise<SkipSegment[]>;
  invalidate?(id: string): void;
  // Upstream URLs + headers for proxy/transcoder; never sent to the client.
  upstream(
    id: string,
    kind: "video" | "audio",
    quality?: number,
  ): Promise<{
    url: string;
    headers: Record<string, string>;
    contentLength?: number;
  }>;
}
