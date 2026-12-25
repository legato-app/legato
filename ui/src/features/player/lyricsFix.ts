/** Timing fixed by hand: song time = lyric time × rate + offset (ms). */
export type LyricsFix = { offset: number; rate: number }
export const NO_FIX: LyricsFix = { offset: 0, rate: 1 }

/** The saved fixes (settings `lyricsSync`) with this song's replaced; null or a fix that changes nothing takes it out. */
export function fixesWith(all: Record<string, LyricsFix>, song: string, fix: LyricsFix | null): Record<string, LyricsFix> {
  const out = { ...all }
  if (fix && (fix.offset || fix.rate !== 1)) out[song] = fix
  else delete out[song]
  return out
}

/** Arrow keys move the lyrics: ← → half a second, ↓ ↑ a tenth (earlier, later). */
export function nudgeOf(code: string): number | null {
  return { ArrowLeft: -500, ArrowRight: 500, ArrowDown: -100, ArrowUp: 100 }[code] ?? null
}

/** The fix moved by `ms`, the speed kept. */
export const nudged = (fix: LyricsFix, ms: number): LyricsFix => ({ ...fix, offset: fix.offset + ms })
