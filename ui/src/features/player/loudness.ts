import { api } from '../../shared/api'
import { isObject, readStored, writeStored } from '../../shared/stored'
import { albumRun } from './fade'
import { onYoutubeLoudness, setKnownLoudness, useLive } from './live'
import { usePlayer } from './store'
import { createLoudness } from './vizLoud'

/**
 * How loud songs are, for Volume normalisation (docs/notes/ideas/volume.md): a YouTube video's figure as YouTube's player
 * gave it, else measured over a play (live.js' levels, before our gain and the volume), kept per video (this PC only,
 * localStorage, like ends.ts). A server's song measured the same way is kept by Rust, with the files'.
 */
const KEY = 'song-loudness'
const MAX = 3000
/** Heard this long at least before a measure counts, ms, and half the song. */
export const MEASURE_MS = 30_000

// Video id → integrated LUFS.
const known = readStored<Record<string, number>>(KEY, {}, isObject)
// Videos whose figure came from YouTube since launch: over the whole song, it beats a measure of what was heard.
const figured = new Set<string>()

const tenth = (lufs: number) => Math.round(lufs * 10) / 10

const loudnessOf = (video: string | undefined): number | null => {
  const lufs = video ? known[video] : undefined
  return typeof lufs === 'number' && Number.isFinite(lufs) ? lufs : null
}

/** Fewer figures than this say nothing of what is usual here. */
const ENOUGH = 20

/** How loud the videos known here usually are (their median), LUFS: where one nobody knows starts. Null: too few yet. */
export function usualLoudness(): number | null {
  const figures = Object.keys(known).map(loudnessOf).filter((lufs) => lufs !== null).sort((a, b) => a - b)
  return figures.length < ENOUGH ? null : figures[Math.floor(figures.length / 2)]
}

/** `video` is `lufs` loud. */
export function rememberLoudness(video: string, lufs: number) {
  const rounded = tenth(lufs)
  if (!Number.isFinite(lufs) || lufs < -70 || known[video] === rounded) return
  delete known[video]
  known[video] = rounded
  const ids = Object.keys(known)
  if (ids.length > MAX) for (const old of ids.slice(0, ids.length - MAX)) delete known[old]
  writeStored(KEY, known)
}

/**
 * The loudness `video` is levelled by, LUFS: its album's when `album` (its videos, itself included) is played in order
 * and all of them are known, so they keep their differences; else its own; null when not known yet.
 */
export function levelledBy(video: string, album: (string | undefined)[]): number | null {
  const songs = album.map(loudnessOf)
  // shortcut: every song counts the same whatever its length, weigh by length if an album with a long quiet song plays too loud.
  if (songs.length > 1 && songs.every((lufs) => lufs !== null)) return 10 * Math.log10(songs.reduce((sum, lufs) => sum + 10 ** (lufs! / 10), 0) / songs.length)
  return loudnessOf(video)
}

/** What plays, if its loudness is worth keeping: a video, or a server's song (a radio station has none, a file its own measure). */
function measured(): string | undefined {
  const now = usePlayer.getState().now
  if (now?.via === 'youtube') return now.youtubeId
  return now?.via === 'server' && !now.path?.startsWith('server:radio:') ? now.path : undefined
}

/**
 * While Volume normalisation is on: tells live.js how loud the video playing is known to be, and learns those it doesn't
 * know, measured while `untouched()` (no edit of the Live Editor in the levels). Returns the stop.
 */
export function startLoudness(untouched: () => boolean): () => void {
  const meter = createLoudness()
  let song: string | undefined
  let video = false
  let heard = 0
  let length = 0
  let peak = 0
  let last = performance.now()
  // The song's measure kept once enough was heard; then the meter starts over for the next.
  const keep = () => {
    const lufs = meter.reading().integrated
    if (!song || lufs === null || heard < Math.max(MEASURE_MS, length / 2) || figured.has(song)) return
    if (video) rememberLoudness(song, lufs)
    else void api.keepLoudness(song, tenth(lufs), peak).catch(() => {})
  }
  const follow = () => {
    const p = usePlayer.getState()
    const next = measured()
    if (next !== song) {
      keep()
      meter.reset()
      song = next
      video = p.now?.via === 'youtube'
      heard = length = peak = 0
    }
    const lufs = song && video ? levelledBy(song, albumRun(p).map((i) => p.list[i].ids.youtube)) : null
    setKnownLoudness(song && lufs !== null ? { video: song, lufs } : null, usualLoudness())
  }
  follow()
  const offSong = usePlayer.subscribe((s, prev) => {
    if (s.now !== prev.now) follow()
    if (s.durationMs) length = s.durationMs
  })
  const offLevels = useLive.subscribe((s, prev) => {
    if (!s.levels || s.levels === prev.levels) return
    const t = performance.now()
    const ms = usePlayer.getState().playing ? Math.min(250, t - last) : 0
    last = t
    if (!song || !untouched()) return
    meter.push(s.levels, ms)
    peak = Math.max(peak, s.levels.peak)
    heard += ms
  })
  onYoutubeLoudness((of) => {
    figured.add(of.video)
    rememberLoudness(of.video, of.lufs)
  })
  return () => {
    keep()
    offSong()
    offLevels()
    onYoutubeLoudness(null)
    setKnownLoudness(null, null)
  }
}
