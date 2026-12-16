/**
 * What a theme's code hears of the app (plan-v2 "Theme code", slice 5): less than a plugin does. A song is its title,
 * artist and album, never a library id, a file, a page or a cover's address: the cover is the app's own CSS variable
 * `--now-art`, which the theme's CSS can use but its code never reads. Pure: types only.
 */
import type { LibraryTrack } from '../../shared/api'
import { pluginQueue } from '../plugins/shapes'
import type { NowPlaying } from '../player/store'
import { lineAt } from '../player/lyricsAt'

/** The CSS variable the app keeps on the cover of what plays (`url(...)`, or `none`). */
export const NOW_ART_VAR = '--now-art'

export interface ThemeSong {
  title: string
  artist: string
  album: string | null
  /** `--now-art` shows its cover. */
  art: boolean
}

/** 'state': what plays (null: nothing), whether it plays, its length. Also `theme.player.state()`'s answer. */
export function themeState(now: NowPlaying | undefined, song: LibraryTrack | undefined, playing: boolean, durationMs: number | null, art: boolean) {
  const track: ThemeSong | null = now ? { title: now.title, artist: now.artist, album: song?.album ?? null, art } : null
  return { track, playing: !!now && playing, durationMs }
}

/** 'position': where the song is, 4 times a second while it plays. */
export const themePosition = (positionMs: number, durationMs: number | null) => ({ positionMs: Math.max(0, Math.round(positionMs)), durationMs })

/** 'queue': the songs around the current one, in play order (a plugin's, without their ids). Also `theme.player.queue()`'s answer. */
export function themeQueue(list: LibraryTrack[], order: number[], index: number) {
  const { index: at, tracks } = pluginQueue(list, order, index)
  return { index: at, tracks: tracks.map(({ title, artist, durationMs }) => ({ title, artist, durationMs })) }
}

/** 'lyrics': the line being sung (null: none yet, or no synced lyrics), and the next one. Lines on the song's time. */
export function themeLyrics(lyrics: { lines: { ms: number; text: string }[] } | null, positionMs: number) {
  const lines = lyrics?.lines ?? []
  const at = lineAt(lines, positionMs)
  return { line: at >= 0 ? lines[at].text : null, next: lines[at + 1]?.text ?? null, index: at }
}

/** 'window': its size, and whether it has the focus and shows. */
export const themeWindow = (width: number, height: number, focused: boolean, visible: boolean) => ({ width: Math.round(width), height: Math.round(height), focused, visible })
