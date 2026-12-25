import { create } from 'zustand'
import { holdFullscreen } from '../../app/fullscreen'
import { useSettings } from '../../app/settings'
import { songKey } from './effects'
import { karaokeKeys } from './karaokeKeys'
import { fixesWith, NO_FIX, nudged, type LyricsFix } from './lyricsFix'
import { usePlayer } from './store'

/**
 * Karaoke mode (Karaoke.tsx, loaded when first opened): the window in full screen, the lyrics big over the blurred
 * cover. State and keys live here, in the first chunk, so Esc and K work even while the screen is still loading.
 */
export const useKaraoke = create<{ open: boolean }>(() => ({ open: false }))

const screen = holdFullscreen('karaoke-fullscreen', () => useKaraoke.getState().open, () => closeKaraoke())
screen.restore()
let unkey: (() => void) | undefined

/** Lyrics fix of the song playing now (the same one the lyrics panel shows, saved the same way). */
export const nowFix = (): LyricsFix => {
  const song = songKey(usePlayer.getState().now)
  return (song && useSettings.getState().settings.lyricsSync[song]) || NO_FIX
}

/** Lyrics timing of the playing song moved by `ms`; null = back to none. */
export function nudgeLyrics(ms: number | null) {
  const song = songKey(usePlayer.getState().now)
  if (!song) return
  const fix = ms === null ? null : nudged(nowFix(), ms)
  useSettings.getState().update({ lyricsSync: fixesWith(useSettings.getState().settings.lyricsSync, song, fix) })
}

export function openKaraoke() {
  if (useKaraoke.getState().open || !usePlayer.getState().now) return
  useKaraoke.setState({ open: true })
  unkey = karaokeKeys(closeKaraoke, nudgeLyrics)
  void screen.enter()
}

export function closeKaraoke() {
  if (!useKaraoke.getState().open) return
  useKaraoke.setState({ open: false })
  unkey?.()
  unkey = undefined
  screen.leave()
}

export const toggleKaraoke = () => (useKaraoke.getState().open ? closeKaraoke() : openKaraoke())
