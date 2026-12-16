import type { NowPlaying } from '../player/store'

/**
 * Which remix file the playing song makes (`.lmix`, docs/lmix.md): its YouTube video's (version 1, no audio), or its
 * own audio for a library song playing from this PC's file (version 2). Null: neither (a server's song, a preview, a
 * dropped file outside the library). Pure: the menus ask it without loading the remix code.
 */
export function mixSong(now: Pick<NowPlaying, 'via' | 'youtubeId' | 'trackId' | 'path'> | null | undefined): { video: string } | { audio: string } | null {
  if (!now) return null
  if (now.via === 'youtube' && now.youtubeId) return { video: now.youtubeId }
  if (now.via === 'local' && now.path && (now.trackId ?? 0) > 0) return { audio: now.path }
  return null
}
