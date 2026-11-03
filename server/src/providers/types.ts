export interface MediaItem {
  id: string;
  title: string;
  channelTitle?: string;
  channelId?: string;
  thumbnail?: string;
  duration?: number /*sec*/;
  publishedAt?: string /*ISO*/;
  live?: boolean;
}
export interface Channel {
  id: string;
  title: string;
  thumbnail?: string;
}
export interface Page<T> {
  items: T[];
  nextPageToken?: string;
}

export interface PlaybackInfo {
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
  connectUrl?: string;
  error?: string;
}

export interface Provider {
  id: string;
  name: string;
  status(): Promise<ProviderStatus>;
  feed(pageToken?: string): Promise<Page<MediaItem>>;
  subscriptions(pageToken?: string): Promise<Page<Channel>>;
  channel(channelId: string, pageToken?: string): Promise<Page<MediaItem>>;
  search(q: string, pageToken?: string): Promise<Page<MediaItem>>;
  resolve(id: string, quality?: number): Promise<PlaybackInfo>;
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
