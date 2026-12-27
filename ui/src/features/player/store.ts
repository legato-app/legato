import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../../app/store'
import { api, type Chapter, type LibraryTrack, type PlayerCommand, type PlayerStatus, type Refused, type Track } from '../../shared/api'
import { markBroken } from '../library/broken'
import type { Box } from '../../shared/artbox'
import { fold, region } from '../../shared/format'
import { endListen, onVerdict, progress, session, SKIP_MS, startListen } from './listens'
import { albumGoesOn, albumRun, demoGain, demoLength, fadeGain, NO_FADE, overlapDue, PICK_IN_S, type Fade } from './fade'
import { sweetFade } from './sweet'
import { endsOf } from './sweetData'
import { fitsList, insertAt, keepQueued, madeByHand, moveAfter, moveInOrder, nextIndex, placeIn, playOrder, queued, tooLong, type Repeat } from './queue'
import { moveToSlot } from '../../shared/order'
import { offered } from '../../shared/liteCuts'
import { keepParts, partIn, partOf, partRows } from './videoParts'
import { contextOf, playSource, type FromKind } from './fromLabel'
import { lowRated, type Variety } from './score'
import { RECENT_S, shapedOrder, SHARP, shuffleWeight, smartOrder, steered } from './shuffle'
import { primaryArtist } from '../library/filter'
import { tasteFor, useTaste } from './taste'
import { keptId } from './mergedSongs'
import { isFull, isNative, nativePath, SERVER_PATH, serverDown, toFind, vias, viaOfPath, type Via } from './sources'
import { sampling, useSample } from './sample'
import { formatDuration } from '../../shared/format'
import { endCut, isUndone, landed, rememberUndone, toSkip, useSponsor } from './sponsor'
import { offerEnd, rememberEnd, rememberStart, songEnd, songStart } from './ends'
import { bindLiveFrame, onEndHeard, onLeadHeard } from './live'
import { closeWatch, openWatch, sendWatch, watching } from './watch'
import { ytPost, type YtUpdate } from './youtube'
import { tr } from '../../shared/i18n/i18n'
import { explain, outputFailed } from '../../shared/errors'
import { offline } from '../../shared/online'
import { note, report } from '../../shared/diag'
import { linuxApp, phoneApp } from '../../shared/platform'
import type { PickWhy } from './pickWhy'
import { usePickWhy } from './pickWhyStore'
import { readStored, removeStored, writeStored } from '../../shared/stored'

/** via youtube = embed plays it, else Rust engine (local file, or Apple preview held in memory). */
export interface NowPlaying {
  title: string
  artist: string
  via: Via
  youtubeId?: string
  /** Library row, to highlight it in lists. None = dropped file. */
  trackId?: number
  /** Local file path (format shown in readout). */
  path?: string
  /** Apple Music page of a preview (Apple terms: previews link to the store). */
  page?: string
}

/** Where a queue starts when it isn't at the first song's beginning, nor from the page on screen. */
export interface QueueStart {
  ms?: number
  source?: Pick<PlayerState, 'from' | 'fromKind' | 'fromId'>
}

interface PlayerState {
  now?: NowPlaying
  playing: boolean
  positionMs: number
  durationMs: number | null
  volume: number
  /** One queue for every source: next/prev walk it, each track through its best source. */
  list: LibraryTrack[]
  index: number
  /** List indexes in play order (shuffled or not). */
  order: number[]
  /** List indexes the user queued (Play next, Add to queue, dropped into Up next): Up next shows them first. */
  added: number[]
  /** List indexes whose place the user made: moved there, or next after a song they removed. */
  arranged: number[]
  /** What the queue was started from (the page it was played on), for Up next's "Then from …". */
  from?: string
  /** What `from` is (its icon in Now Playing) and, for a playlist, its id (its own cover). */
  fromKind?: FromKind
  fromId?: number
  /** The queue is a radio (radio.ts): endless, songs like the last few come as Up next runs out. */
  radio: boolean
  /** The queue is an Auto-DJ (autoDj.ts): songs of these library ids come by its rules as Up next runs out. */
  dj?: number[]
  shuffle: boolean
  repeat: Repeat
  /** Fades between songs and on pause (Settings › Player, Advanced). */
  fade: Fade
  /** Settings › Playback › Skip long songs: minutes, 0 = off. */
  skipLong: number
  /** Settings › Playback › No fade within an album: songs of one album played in a row, no fades between them. */
  gaplessAlbums: boolean
  /** Settings › Playback › Sweet fades: each fade between two songs follows their tempos (sweet.ts). */
  sweetFades: boolean
  /** Settings › Playback › Smart shuffle: artists spread, songs heard lately last (shuffle.ts). */
  smartShuffle: boolean
  /** Settings' Variety: how sharply Shuffle follows the score. */
  shuffleVariety: Variety
  /** Settings › Playback › Early endings: a video ends where its song does (ends.ts). */
  earlyEnds: boolean
  /** Settings › Playback › Skip silence: songs start on the music and end where it ends (ends.ts, engine for local files). */
  skipSilence: boolean
  /** Settings › Playback › Volume normalisation: the engine is told how loud local and server songs are. */
  normalise: boolean
  /** Its album gain wherever a file's tags have one, not only in an album played in order (theme/normalisation.ts). */
  albumGain: boolean
  /** Settings › Playback › Skip non-music parts: SponsorBlock's marked intros, skits, outros (sponsor.ts). */
  skipNonMusic: boolean
  /** Settings › Appearance › Progress bar › Song's shape: local songs' shapes asked for (Progress.tsx). */
  songShape: boolean
  /** Fade in of the current track, s: full after the previous one, short after a skip (if asked), 0 = none. */
  fadeIn: number
  /** Where the current item started (resume), ms. */
  startAt: number
  /** Where the music began after a skipped silence or intro, ms: the fade in counts from here. */
  fadeFrom: number
  /** Bumped each time an item starts (song, other upload, gapless move): per-song UI state checks it. */
  playId: number
  /** The play (`playId`) whose video is loading or waiting for data (YouTube's buffering): the bar and the phone's
   *  notification hold still, no sound comes. Another play's id = none. */
  bufferingId: number
  /** The play (`playId`) stopped with more music on its way by itself: the network to come back, the next song looked up.
   *  Not `playing`, yet the page must stay awake for it (`media.ts` `musicWanted`). Another play's id = none. */
  awaitedId: number
  /** The play (`playId`) paused for a call, played on when the call ends (`unplug.ts`). Another play's id = none. */
  callId: number
  /** With `callId`: Play was pressed during the call (a phone), see `waitsForCall`. */
  callAsked: boolean
  /** Restored paused (after an update): the first item loads without playing. */
  hold: boolean
  /**
   * The other embed (overlap): its song fading out while the next one plays, then stopped (done) and kept for the next
   * overlap. Never unmounted while a YouTube song plays: removing an embed stalled the other one's video ~15 s, sound
   * gone after the fade (Chromium, 2026-10-28). key = its frame's; end = its song's end (ms), where the overlap was
   * timed and its fade out reaches silence.
   */
  /** `cue`: stopped with the next song loaded in it (cueNext), for Next to start it at once. */
  tail: { key: number; videoId: string; end: number; done: boolean; cue?: boolean } | null
  /** Key of the playing embed; the two embeds swap roles at each overlap. */
  frameKey: number
  toggleShuffle: () => void
  /** off → all → one → off. */
  cycleRepeat: () => void
  /** Dropped files (not in library): engine queue after current file. */
  upcoming: string[]
  /** Full-screen Now Playing. */
  full: boolean
  setFull: (full: boolean) => void
  /** via = force a source for the first track (context menu "Play via"). */
  /** `shuffle`: turned on or off with it, else left as it is. */
  /** `start`: where in the first song, and the list it is played from when that isn't the page shown. */
  playTracks: (list: LibraryTrack[], index: number, via?: Via, shuffle?: boolean, start?: QueueStart) => void
  /** next = right after the current track, else after the songs already queued (`mine` = false: similar songs, at the end). Nothing playing: plays them. */
  enqueue: (tracks: LibraryTrack[], next: boolean, mine?: boolean) => void
  /** Drops songs (list indexes) from the play order, the current one aside. */
  dequeue: (gone: number | readonly number[]) => void
  /** Up next, dragged: list index `i` goes where `j` is in the play order. */
  move: (i: number, j: number) => void
  /** Up next, dragged: list index `i` lands at play-order position `at`. */
  moveTo: (i: number, at: number) => void
  /** Songs dropped into Up next at play-order position `at`. Nothing playing: plays them. */
  enqueueAt: (tracks: LibraryTrack[], at: number) => void
  /** Up next emptied: nothing after the current song. */
  clearNext: () => void
  /** Queue item `index` through `via` (default: best source). auto = previous one ended; from = start position, ms. */
  playAt: (index: number, via?: Via, opts?: { auto?: boolean; from?: number; hold?: boolean; back?: boolean }) => Promise<void>
  /** Last session's queue, picked up where it stopped. */
  resume: (s: { list: LibraryTrack[]; index: number; order: number[]; added?: number[]; arranged?: number[]; shuffle: boolean; repeat: Repeat; positionMs: number; via?: Via; paused?: boolean; from?: string; fromKind?: FromKind; fromId?: number }) => void
  /** Plays a song change on the current song: fade out, silence, fade in (curve editor's Try it). */
  previewFade: () => void
  /** Sends volume × fade to whatever plays. force = even if unchanged. */
  applyVolume: (force?: boolean) => void
  playFiles: (paths: string[]) => void
  toggle: () => void
  /** Plays (true) or pauses (false), with the usual fade; nothing when it already does. */
  setPlaying: (on: boolean) => void
  /** Pause at once, no fade (headphones unplugged: not a moment out of the speakers). */
  pauseNow: () => void
  /** Sleep timer: volume down over `ms`, then pause (volume back for next time). */
  sleep: (ms: number) => void
  /** Alarm: volume up from silence over `ms` (the songs after keep rising: the ramp outlasts them). */
  wake: (ms: number) => void
  seek: (ms: number) => void
  /** auto = track ended by itself (repeat one replays it). */
  step: (delta: 1 | -1, auto?: boolean) => void
  setVolume: (volume: number) => void
  /** Mute, or back to the last audible volume (never a jump to full: half when none is known). */
  toggleMute: () => void
  onYoutube: (u: YtUpdate) => void
  onLocal: (s: PlayerStatus) => void
}

/** Sound comes out now: asked to play, and no video still loading. */
export const sounding = ({ playing, playId, bufferingId }: Pick<PlayerState, 'playing' | 'playId' | 'bufferingId'>) => playing && bufferingId !== playId

/** Play pressed during a phone's call: the song starts as the call ends, a second press takes that back. */
export const waitsForCall = ({ playing, playId, callId, callAsked }: Pick<PlayerState, 'playing' | 'playId' | 'callId' | 'callAsked'>) => !playing && callAsked && callId === playId

/** What every play button says, and whether it shows (and does) Pause. */
export function playButton(p: PlayerState): { label: string; pauses: boolean } {
  if (waitsForCall(p)) return { label: tr('Plays after the call'), pauses: true }
  return { label: p.playing ? tr('Pause') : tr('Play'), pauses: p.playing }
}
export const usePlayButton = () => usePlayer(useShallow(playButton))

// Songs from recommendations play without joining the library: negative ids, one per video for the session.
const remoteIds = new Map<string, number>()

/** Service track → queue item, not in the library (no history, no playlists). */
let queueEnd: (() => Promise<unknown>) | null = null
/** Called when Up next runs out; the songs it added, if any, play once it is done. */
export const onQueueEnd = (fn: () => Promise<unknown>) => void (queueEnd = fn)
/** Called after the user turned Shuffle on or off, with the play order from before (shuffleRedraw.ts). */
let shuffleToggled: ((before: { order: number[]; index: number }) => void) | null = null
/** The songs a redraw took out of the play order for its own: not removed by the user, they come back with Shuffle off. */
let setAside: () => readonly number[] = () => []
export const onShuffleToggle = (fn: (before: { order: number[]; index: number }) => void, aside: () => readonly number[]) => void ([shuffleToggled, setAside] = [fn, aside])
/** A run-out's ask in flight (its `seq`: a song played since asks for itself); the step right after its answer (that one never asks again). */
let asking = -1
let again = false

export function remoteTrack(t: Track): LibraryTrack {
  // A part of a split video is a row of its own (videoParts.ts).
  const part = partOf(t as LibraryTrack)
  const key = (t.ids.youtube ?? `${t.artist}\u0000${t.title}`) + (part ? `#${part.startMs}` : '')
  let id = remoteIds.get(key)
  if (id === undefined) remoteIds.set(key, (id = -(remoteIds.size + 1)))
  return { ...t, id, added: 0, addedAt: null }
}

export const isRemote = (t: { id: number }) => t.id < 0

/** Library row of what plays, else its queue item (a recommendation). */
export function nowTrack(): LibraryTrack | undefined {
  const { now, list } = usePlayer.getState()
  if (now?.trackId === undefined) return undefined
  return useStore.getState().tracks.find((t) => t.id === now.trackId) ?? list.find((t) => t.id === now.trackId)
}

/** Same, as a hook. */
export function useNowTrack(): LibraryTrack | undefined {
  const id = usePlayer((s) => s.now?.trackId)
  const lib = useStore((s) => (id === undefined ? undefined : s.tracks.find((t) => t.id === id)))
  const queued = usePlayer((s) => (id === undefined ? undefined : s.list.find((t) => t.id === id)))
  return lib ?? queued
}

/** Asked when a song ends on its own, before the next one starts: true = taken over (an update installs right there). */
let beforeNext: (() => boolean) | null = null
export const onSongEnd = (f: (() => boolean) | null) => void (beforeNext = f)
// Sleep timer, "end of this song": the next one doesn't start; f runs instead.
let stopAtEnd: (() => void) | null = null
export const stopAfterSong = (f: (() => void) | null) => {
  stopAtEnd = f
  endStaleRun()
}

// Listening room, as a listener (features/rooms): the songs, skips and seeks are the room's; `held` says so. The
// room's own moves pass through `roomMove`.
let held: (() => void) | null = null
export const holdControls = (f: (() => void) | null) => void (held = f)
/** True, and said, when a room holds the controls: for what loads a queue without `playTracks`. */
export const heldByRoom = () => !!held && (held(), true)
export function roomMove<T>(f: () => T): T {
  const h = held
  held = null
  try {
    return f()
  } finally {
    held = h
  }
}

// Embed iframe, bound by PlayerBar.
let frame: HTMLIFrameElement | null = null
export const bindFrame = (el: HTMLIFrameElement | null) => void (frame = el)
// Other embed stopped, kept for the next overlap.
/** Told each seek asked of the player (plugins' `seek` event). */
export const seekListeners = new Set<(ms: number) => void>()
const stopTail = (t: PlayerState['tail']) => t && { ...t, done: true }
// Songs not found are left alone; lookups stop a while once YouTube refuses one (never around it), and a minute once several
// in a row got no answer (`findError`): a queue on repeat would ask for ever.
let nfOf: number[] | undefined
let nfSet: ReadonlySet<number> = new Set()
let findOff = 0
const REFUSED_MS = 5 * 60_000
let findError: unknown
let unanswered = 0
const UNANSWERED_MAX = 3
/** The songs not found, as a set built once per list. */
function notFoundSet() {
  const { notFound } = useStore.getState()
  if (notFound !== nfOf) [nfOf, nfSet] = [notFound, new Set(notFound)]
  return nfSet
}
// Looked up this session with nothing to play in the end (not found, the video belongs to another song's row, its own row is
// gone): not asked again and again. A lookup that failed (no network…) said nothing of the song: a minute only, its error kept.
const foundNothing = new Map<string, { until: number; error?: unknown }>()
const FAILED_MS = 60_000
// By its name too: a song removed from the library gives its id to the next one added.
const lookedUpAs = (t: LibraryTrack) => `${t.id} ${t.artist} ${t.title}`
function lookedUp(t: LibraryTrack) {
  const vain = foundNothing.get(lookedUpAs(t))
  return vain && Date.now() < vain.until ? vain : undefined
}
const findable = (t: LibraryTrack) => Date.now() >= findOff && toFind(t, notFoundSet()) && !lookedUp(t)
/** Plays here, or will once its YouTube version is looked up (Against Liner 13). */
export const canPlay = (t: LibraryTrack) => vias(t).length > 0 || findable(t)
// The queue passes over it: nothing to play it with, or longer than Skip long songs (known lengths only).
export const passOver = (t: LibraryTrack, longMin: number) => !canPlay(t) || tooLong(t.durationMs, longMin)
/** List index of what plays when the current song ends (`auto`), or on Next; null = nothing left. */
export const nextUp = (p: Pick<PlayerState, 'list' | 'order' | 'index' | 'repeat' | 'skipLong'>, auto = true) => nextIndex(p.order, p.index, 1, p.repeat, auto, (j) => passOver(p.list[j], p.skipLong))
// The library's row now: the queue's copy may predate a version found, or name a row folded into another since.
const fresh = (t: LibraryTrack) => {
  const { tracks } = useStore.getState()
  return tracks.find((x) => x.id === t.id) ?? tracks.find((x) => x.id === keptId(t.id)) ?? t
}
// List index i, next after the current song, carries on its album: no fades between them. The sleep timer's last song
// still fades out.
const albumGoesOnAt = (p: PlayerState, i: number | null) => p.gaplessAlbums && !stopAtEnd && i === p.index + 1 && albumGoesOn(p.list[p.index], p.list[i])

/**
 * The current song's fades: no fade out (so no overlap) when the next song carries on its album. Looked at once the
 * fade out is due only: before it, the fade out doesn't touch the volume anyway.
 */
export function songFade(p: PlayerState): Fade {
  const next = () => nextUp(p)
  // Sweet fades: the fade out follows the pair's tempos, looked at in the last 15 s only (the longest a fade runs is 12).
  let fade = p.fade
  if (p.sweetFades && p.durationMs && p.positionMs >= p.durationMs - SWEET_WINDOW_MS) {
    const i = next()
    if (i !== null) fade = { ...fade, out: sweetFade(endsOf(p.list[p.index]), endsOf(p.list[i]), fade).out }
  }
  if (!p.gaplessAlbums || !overlapDue(p.positionMs, p.durationMs, fade)) return fade
  return albumGoesOnAt(p, next()) ? { ...fade, out: 0 } : fade
}

const SWEET_WINDOW_MS = 15_000

/** Seconds of fade in for song `t` coming on its own after the one playing now: the set ones, or the pair's under Sweet fades. */
const fadeInFor = (p: PlayerState, t: LibraryTrack) => (p.sweetFades ? sweetFade(endsOf(p.list[p.index]), endsOf(t), p.fade).in : p.fade.in)

// The number of the last run asked of the engine, which each of its reports gives back: they lag, and one of another run says
// nothing of this one, though both hold the same songs. From the clock: the engine outlives a reload of the page.
let engineRun = Date.now()
// Bumped per playAt: a slow answer (a preview, a song looked up, similar songs) must not override a later choice.
let seq = 0
// The `seq` of a song being looked up (`lookUp`): it is what comes next, whatever the song still playing does.
let lookingUp = -1

const send = (cmd: PlayerCommand) => api.player(cmd).catch((e) => useStore.setState({ error: String(e) }))
// Embed, or the watch page when the embed refused the video: same commands.
const yt = (func: string, ...args: unknown[]) => (watching() ? sendWatch(func, args) : ytPost(frame, 'command', func, args))
export const fileTitle = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '')
// The gapless run the engine was given: list indexes in play order, the one playing first. Empty: it holds none of the queue's songs.
let run: number[] = []
/** The local and server songs that follow `index` with nothing else between them. A radio station never ends: it stays alone (the
 *  next one would only hold a second stream open). */
function runFrom({ list, order, shuffle, repeat, skipLong }: PlayerState, index: number): number[] {
  const live = (t: LibraryTrack) => !!t.ids.server?.startsWith('radio:')
  const out = [index]
  if (shuffle || repeat === 'one' || stopAtEnd || live(list[index])) return out
  let [last] = localPaths([list[index]])
  for (const i of order.slice(order.indexOf(index) + 1)) {
    if (passOver(list[i], skipLong)) continue
    const [path] = localPaths([list[i]])
    // The same file twice in a row ends the run: its reports couldn't tell one play from the other.
    if (!isNative(vias(list[i])[0]) || live(list[i]) || path === last) break
    out.push(i)
    last = path
  }
  return out
}
/** What comes next is the queue's to say: once it isn't what the engine holds, the engine keeps the song that plays and drops the
 *  rest, and the store starts the next one. The only place that decides it, whatever changed (the subscription below). */
function endStaleRun() {
  if (run.length < 2) return
  const p = usePlayer.getState()
  if (run[0] === p.index && run[1] === nextUp(p) && !stopAtEnd) return
  void send({ type: 'truncate' })
}
/**
 * Play order for `list` from `current`: smart shuffle's unless off. Shaped once the taste store has loaded (docs/recommendation.md ›
 * Shuffle: songs rested longest and the ones you like tend to come sooner, those you skip later, none is ever out, artists apart);
 * before that, artists spread. Songs heard in the last day and songs rated 1-2 come last. Never waits: a cold store gives the plain
 * smart order.
 */
function shuffleOrder(p: PlayerState, list: LibraryTrack[], current: number, shuffle: boolean): number[] {
  // A video split by its chapters keeps its parts together, in time order (videoParts.ts).
  return keepParts(songOrder(p, list, current, shuffle), list)
}

function songOrder(p: PlayerState, list: LibraryTrack[], current: number, shuffle: boolean): number[] {
  if (!shuffle || !p.smartShuffle) return playOrder(list.length, current, shuffle)
  const { stats } = useStore.getState()
  const now = Date.now() / 1000
  const recent = (i: number) => (stats[list[i].id]?.[1] ?? 0) >= now - RECENT_S
  const artists = list.map((t) => t.artist)
  const { loaded, signals } = useTaste.getState()
  if (!loaded) return smartOrder(artists, current, recent)
  const taste = tasteFor(stats, signals)
  const weights = list.map((t) => shuffleWeight(t, taste, now, SHARP[p.shuffleVariety]))
  return shapedOrder(artists, current, (i) => recent(i) || lowRated(taste.rating(list[i])), weights)
}

// The songs the app chose itself (the run-out's, a mix from a song's, the Auto-DJ's), by id: an early skip of one steers the others
// of its artist even with Shuffle off. Songs you queued and a playlist's own never are. Emptied when a new queue is played.
const picks = new Set<number>()
/** Plays the app's own picks (a mix, New for you), each with why it came up; `from` = the first that is a pick (a mix's seed is not). The
 * reasons go in after `playTracks`, which forgets the earlier ones. */
export function playPicks(list: LibraryTrack[], why: ReadonlyMap<number, PickWhy>, from = 0) {
  usePlayer.getState().playTracks(list, 0)
  usePickWhy.setState(Object.fromEntries(why), true)
  markPicks(list.slice(from).map((t) => t.id))
}

/** Songs the app picked (not the user): kept for the skip steering below. `[]` forgets them. */
export function markPicks(ids: readonly number[]) {
  if (!ids.length) {
    picks.clear()
    usePickWhy.setState({}, true)
  }
  for (const id of ids) picks.add(id)
}

// An early skip steers Shuffle at once (docs/recommendation.md › In the session): that artist leaves the next songs; skipped twice this
// session, all of theirs go to the end. Songs you queued stay put. Shuffle off: the same for the app's own picks, by that artist only, a
// catalog song's skip included (it never moves what Shuffle placed).
onVerdict((play) => {
  if (play.completed || play.listenedMs >= SKIP_MS) return
  const { shuffle, smartShuffle, list, order, index, added } = usePlayer.getState()
  const key = (t: LibraryTrack) => fold(primaryArtist(t.artist))
  const skipped = list.find((t) => t.id === play.trackId)
  const artist = skipped && key(skipped)
  const shaped = shuffle && smartShuffle && !!skipped && !isRemote(skipped)
  if (!artist || !(shaped || (!shuffle && picks.has(skipped.id)))) return
  const theirs = new Set(list.filter((t) => key(t) === artist).map((t) => t.id))
  let skips = 0
  for (const [id, n] of session.skips) if (theirs.has(id)) skips += n
  // The parts of a split video stay with it (a skip of its first seconds is a jump to a part).
  usePlayer.setState({ order: steered(order, order.indexOf(index), (i) => key(list[i]) === artist && !partOf(list[i]) && (shaped || picks.has(list[i].id)), new Set(added), skips >= 2) })
})

// Last volume sent to the playing source (fades send many).
let sent = -1

// Extra volume factor over time (pause fades, fade preview), stepped at 30 Hz. A new ramp replaces the running one.
let gainNow = 1
// Last audible volume, for unmute.
let audible = 0.5
let rampTimer: ReturnType<typeof setInterval> | undefined
// The ramp running is a pause's (toggle): the player still sounds, and is paused at its end only.
let pauseFading = false
function stopRamp() {
  clearInterval(rampTimer)
  gainNow = 1
  pauseFading = false
}
// Another app speaks over the phone's music (a navigation's voice): Android can't lower our engine's sound, so we do.
// Chromium lowers YouTube's by itself.
const LOWERED = 0.2
let lowered = false
export function lowerSound(on: boolean) {
  if (on === lowered) return
  lowered = on
  usePlayer.getState().applyVolume()
}

function ramp(gain: (t: number) => number, ms: number, done?: () => void) {
  clearInterval(rampTimer)
  pauseFading = false
  const start = performance.now()
  const tick = () => {
    const t = Math.min(1, (performance.now() - start) / ms)
    gainNow = gain(t)
    usePlayer.getState().applyVolume()
    if (t < 1) return
    stopRamp()
    done?.()
    usePlayer.getState().applyVolume(true)
  }
  rampTimer = setInterval(tick, 33)
  tick()
}

// The number (`seq`) of the file still measured before the engine gets it: what plays meanwhile is the song it replaces.
let measuring = -1
// Asked while nothing played: the engine holds the paused song of before, which a toggle would play.
let resting = false
function toggleEngine() {
  if (measuring !== seq || !resting) void send({ type: 'toggle' })
}

/** What the engine was just given starts paused. A pause still fading out would play it again at its end. */
function pauseEngine() {
  stopRamp()
  void send({ type: 'toggle' })
}

// Videos the embed refuses (they play from their watch page; kept between launches, newest 500), videos that can't
// play at all here, and the other uploads still to try for the current track.
// Linux: the list kept before Dec 2026 mixed stalls with refusals, ids only, so it is dropped once: a video really refused
// is found out again at its next play (the embed check, the player's error code).
const BLOCKED = linuxApp ? 'embedRefused' : 'embedBlocked'
if (linuxApp) removeStored('embedBlocked')
const blocked = new Set(readStored<unknown[]>(BLOCKED, [], Array.isArray).filter((x): x is string => typeof x === 'string' && x.length === 11))
function block(video: string) {
  blocked.delete(video)
  blocked.add(video)
  writeStored(BLOCKED, [...blocked].slice(-500))
}
const unplayable = new Set<string>()
// Linux: videos that never started, until the app closes: played again, they go straight to another upload.
const stalled = new Set<string>()
let others: { trackId: number; ids: string[] } | null = null
// Songs skipped for failing since one last played (track ids): once they cover the queue, it stops.
const failedRun = new Set<number>()
// Previous led to the song that starts: one that can't play is passed over backward, until some of it is heard.
let wentBack = false

// The play whose watch page was opened with no network: it holds an error page, which says nothing and never starts.
let pageOffline = -1

/** Where the video shows: the slot, or the embed's own default spot (iframe box). Null: neither is there yet. */
function videoRect(): DOMRect | null {
  return useVideoSlot.getState().rect ?? frame?.getBoundingClientRect() ?? null
}

/** Embed refused the video (owner turned embedding off): same video from YouTube's watch page, where it was. No watch
 *  page on this system (Linux): another upload of the song. `embedFailed`: it answered with an error, nothing plays
 *  there. `why`: which path refused it, for the diagnostics log. */
function playOnWatchPage(video: string, startMs: number, why: string, embedFailed = false) {
  const refusal = `the embed refused the video (${why})`
  // A phone has no watch page (ytwatch.rs: one webview per window): its every try failed, a second later (Dec 2026 log).
  if (!offered('watchPage') || phoneApp) {
    // Nothing is left to wait for from this video.
    clearTimeout(stuckTimer)
    return void tryOtherUpload(video, tr('This video can’t play in apps'), refusal)
  }
  // The embed stops for good: no second player in the background. A failed one is sent nothing. No watch page (above):
  // the embed is the only player, the next upload loads into it.
  if (!embedFailed) ytPost(frame, 'command', 'pauseVideo')
  note('playback', `youtube: ${refusal}, playing it from its watch page`)
  pageOffline = offline() ? usePlayer.getState().playId : -1
  // Cover mode: made hidden, it plays unseen. So is one with no place yet (the first video of a session, or after
  // a file: neither slot nor embed is drawn): PlayerBar places it as it draws them.
  openWatch(video, startMs / 1000, useVideoSlot.getState().hidden ? null : videoRect()).catch(() => tryOtherUpload(video, tr('This video can’t play in apps'), 'the watch page failed to open'))
  // The watch page can sit unstarted too (cookie wall, sign-in page): checked again, a little longer.
  watchForStuck(usePlayer.getState().playId, 15_000)
}

// Stuck embed (review 2026-10-22): some refused videos never send onError; the frame sits unstarted (-1) on YouTube's
// own "Video unavailable" card. A video asked to play that hasn't started 6 s later (not buffering, not paused, not
// loaded paused at launch) = refused.
let ytState: number | undefined
// Any word from the embed (or the watch page) since the video was asked. None: an error page (4G without DNS, 2026-11-06)
// or a slow load, which ytDown.ts tries again; the network's fault, not the video's.
let heard = false
// New video asked: the embed still reports the old one for a moment (late times, its duration). Ignored until a time
// near the new start comes, else the fade in jumps to full volume (review 2026-10-23: skips started loud).
let ytFresh = false
// When the user last paused (0 = playing since, or a new song).
let pausedAt = 0
// YouTube said, since then, that the video rests. It ignores a pause while a video loads, then plays it anyway, however
// late: until it rests, a "playing" nobody asked for is paused again. Later, one comes from YouTube's own controls.
let rested = false
// A pause just sent: a word of before it may still come.
const PAUSE_HOLD_MS = 5000
/** Paused by hand or restored paused, and the video that says it plays was not started from YouTube's own controls. */
function playsByItself(): boolean {
  const { hold, awaitedId, playId, now } = usePlayer.getState()
  if (!hold && !pausedAt) return false
  if (Date.now() - pausedAt < PAUSE_HOLD_MS) return true
  // Its watch page has no controls of its own. Paused for the network only (pauseIfOffline): it may come back by itself.
  return watching(now?.youtubeId) || (!rested && awaitedId !== playId)
}
/** The current play was paused by hand, or restored paused (not `playing`, which the last video's late word can turn off): whatever it waited for (a file, a preview, another upload) loads without a sound. */
export const paused = () => usePlayer.getState().hold || pausedAt > 0
/** The user, or unplugged headphones, paused after `at` (Date.now()). */
export const pausedSince = (at: number) => pausedAt > at
// Play waits this long for a local file's silence scan and loudness, then starts it as it is.
const SILENCE_WAIT_MS = 400
// Songs the engine is told about at a time (`prepare.rs` NEAR).
const PREPARED = 4

const localPaths = (tracks: LibraryTrack[]) => tracks.flatMap((x) => (x.ids.local ? [x.ids.local] : x.ids.server ? [SERVER_PATH + x.ids.server] : []))

/**
 * The engine learns what it needs of local files about to play (cached): their silences, their loudness (Volume
 * normalisation), with the albums they play in order. `paths`: theirs, when the queue's copy may predate the file.
 */
function prepareLocal(indexes: number[], paths?: string[]): Promise<void> {
  const p = usePlayer.getState()
  const { skipSilence, normalise, albumGain } = p
  const near = indexes.slice(0, PREPARED)
  const all = paths?.slice(0, PREPARED) ?? localPaths(near.map((i) => p.list[i]))
  // Server songs: no file to scan; only how loud their server says they are, when wanted.
  const wanted = normalise ? all : all.filter((path) => !path.startsWith(SERVER_PATH))
  if (!wanted.length || (!skipSilence && !normalise)) return Promise.resolve()
  const albums: string[][] = []
  const seen = new Set<number>()
  if (normalise)
    for (const i of near) {
      if (seen.has(i)) continue
      const album = albumRun(p, i)
      album.forEach((j) => seen.add(j))
      // One of its songs plays from elsewhere: the album's loudness can't be known here.
      const files = localPaths(album.map((j) => p.list[j]))
      if (album.length && files.length === album.length) albums.push(files)
    }
  return api.localPrepare(wanted, skipSilence, normalise, albums, albumGain).catch(() => {})
}
/** The next songs of the queue that the engine will play, whatever plays now (a video, a shuffled queue: no run holds them):
 *  measured ahead, so each starts on its gain. */
function prepareNext() {
  const { list, order, index } = usePlayer.getState()
  const place = order.indexOf(index)
  void prepareLocal(order.slice(place + 1, place + PREPARED).filter((i) => isNative(vias(list[i])[0])))
}
// Current song came by the queue moving on (song ended): Skip long songs applies once its length is known.
let reachedAuto = false
// A YouTube play asked, till its first "playing": its time to sound in the diagnostics log (Against Liner 10, measured
// before the next video is cued early). `auto`: the queue moved on by itself.
let soundFrom: { playId: number; at: number; auto: boolean } | null = null
// Play whose next song was cued (Against Liner 10): once a play.
let cuedFor = -1

/** 5 s into a YouTube song: the next one (Next's) loaded in the other embed, stopped (the one kept from the last
 *  overlap, or one made for it); Next then swaps to it (step), an overlap takes it as usual. Not during a fade out, nor in
 *  Lite (one embed). */
function cueNext() {
  const p = usePlayer.getState()
  if (!offered('crossfade') || cuedFor === p.playId || !p.now?.youtubeId || (p.tail && !p.tail.done)) return
  cuedFor = p.playId
  const i = nextUp(p, false)
  const next = i === null ? undefined : fresh(p.list[i])
  // No way to play it yet: looked up now, quietly, then cued (one search per song played, Against Liner 13).
  if (next && findable(next)) return void findAhead(next, p.playId)
  const id = next && vias(next)[0] === 'youtube' ? next.ids.youtube : undefined
  if (!id || id === p.now.youtubeId) return
  usePlayer.setState({ tail: { key: p.tail?.key ?? p.frameKey + 1, videoId: id, end: 0, done: true, cue: true } })
}
// Lookups under way, by song: clicked twice, or reached while looked up ahead, it is one search.
const finding = new Map<number, Promise<boolean | undefined>>()
/** Asks Rust for a song's YouTube version (the imports' pace). True: found, its row plays; false: not found; undefined: refused or
 *  failed (a refusal stops lookups a while). What changed in the library is read either way. */
function findNow(t: LibraryTrack): Promise<boolean | undefined> {
  const asked = finding.get(t.id) ?? askYoutube(t).finally(() => finding.delete(t.id))
  finding.set(t.id, asked)
  return asked
}

async function askYoutube(t: LibraryTrack): Promise<boolean | undefined> {
  let error: unknown
  const found = await api.findNow(t.id).catch((e) => {
    error = e
    const refused = /Too Many Requests/.test(String(e))
    if (refused || ++unanswered >= UNANSWERED_MAX) [findOff, findError, unanswered] = [Date.now() + (refused ? REFUSED_MS : FAILED_MS), refused ? undefined : e, 0]
    report('warn', 'playback', 'youtube: a song not found yet could not be looked up', String(e))
    return undefined
  })
  await useStore.getState().refreshChanged().catch(() => undefined)
  if (found !== undefined) unanswered = 0
  // Rust says a video was found, not that this song's row got it (tracks.rs, `links_another_song`).
  const plays = isFull(fresh(t))
  if (!plays && Date.now() >= findOff) foundNothing.set(lookedUpAs(t), { until: found === undefined ? Date.now() + FAILED_MS : Infinity, error })
  return found && plays
}

async function findAhead(t: LibraryTrack, playId: number) {
  if (!(await findNow(t)) || usePlayer.getState().playId !== playId) return
  cuedFor = -1
  cueNext()
}

/** A song with no way to play it in full comes up (Against Liner 13): its YouTube version looked up now, then it plays;
 *  not found or refused, its preview if it has one, else the queue moves on. A later choice meanwhile wins. */
async function lookUp(index: number, t: LibraryTrack, opts: { auto?: boolean; from?: number; hold?: boolean; back?: boolean }) {
  // The song that plays may end meanwhile: nothing of the old place follows it. (A file just clicked, still measured, is given up:
  // what plays is followed again.)
  if (run.length > 1 || measuring === seq) void send({ type: 'truncate' })
  const mine = (lookingUp = ++seq)
  run = []
  // The queue's place: what comes after it if it isn't found.
  usePlayer.setState({ index, awaitedId: opts.hold ? -1 : usePlayer.getState().playId })
  const { notify, dismissToast } = useStore.getState()
  const toast = notify(tr('Looking for “{title}” on YouTube…', { title: t.title }), { sticky: true, kind: 'info' })
  const found = await findNow(t)
  dismissToast(toast)
  if (mine !== seq) return
  lookingUp = -1
  if (!opts.hold && pausedMeanwhile()) {
    // A room's song is the host's choice: it loads all the same, and waits.
    if (!held) return placeBack()
    opts = { ...opts, hold: true }
  }
  const p = usePlayer.getState()
  const row = fresh(t)
  if (isFull(row)) return void p.playAt(index, vias(row)[0], opts)
  if (row.ids.apple) {
    note('playback', `youtube: ${found === false ? 'not found' : 'not looked up'}, preview played`)
    return void p.playAt(index, 'preview', opts)
  }
  passUnplayable(t, opts.hold, opts.back)
}

/** Paused by hand (the button, a key, the video) since `awaitedId` was set: what was on its way doesn't start by itself. */
const pausedMeanwhile = () => usePlayer.getState().awaitedId === -1 && !usePlayer.getState().playing

/** Starts again, later, the song being looked up or the ask for similar songs, called off by a call (unplug.ts). */
export function onItsWay(): (() => void) | undefined {
  const { index, playAt, step } = usePlayer.getState()
  if (lookingUp === seq) return () => void playAt(index)
  if (asking === seq) return () => step(1, true)
}

/** Until then (ms), a press of Play is a Pause pressed too late: a phone's call has just paused the song itself. */
let pauseMeantUntil = 0
const LATE_PRESS_MS = 1_000

/** The pause just made is the app's own (a call, a count-in, the Music Detector): what comes back plays the music on, unless
 *  it was played, paused, unplugged or changed meanwhile (`callId`). `start`: instead of Play. `phoneCall`: it came by
 *  itself, or Play was pressed during it. */
export function playOnLater(start?: () => void, phoneCall?: 'came' | 'pressed'): () => void {
  usePlayer.setState((s) => ({ callId: s.playId, callAsked: phoneCall === 'pressed' }))
  pauseMeantUntil = phoneCall === 'came' ? Date.now() + LATE_PRESS_MS : 0
  return () => {
    const p = usePlayer.getState()
    if (p.playing || p.callId !== p.playId) return
    // The end of the call isn't a press.
    pauseMeantUntil = 0
    usePlayer.setState({ callAsked: false })
    ;(start ?? p.toggle)()
  }
}

/** Nothing plays from the queue's place: it goes back to the song in the bar, the one Play starts again. */
function placeBack() {
  // A file still measured: it is about to play from there.
  if (measuring === seq) return
  const { now, list, order, index } = usePlayer.getState()
  const inBar = (i: number) => list[i].id === now?.trackId
  if (!list[index] || inBar(index)) return
  // The last one before it, else after it (a song clicked further up).
  const place = order.slice(0, order.indexOf(index)).findLast(inBar) ?? order.find(inBar)
  if (place !== undefined) usePlayer.setState({ index: place })
}

/** The queue's song `t` can't play from anywhere: said, then the queue moves on. Restored paused (`hold`): the next one waits, paused. */
function passUnplayable(t: LibraryTrack, hold = false, back = false): void {
  const { notify } = useStore.getState()
  const off = Date.now() < findOff && toFind(t, notFoundSet())
  const error = lookedUp(t)?.error ?? (off ? findError : undefined)
  if (error) notify(explain(error).text, { kind: 'error' })
  else if (off) notify(`YouTube: ${tr('Too many requests for now: wait a few minutes, then try again.')}`, { kind: 'error' })
  else notify(tr('“{title}” wasn’t found on YouTube: skipped', { title: t.title }), { kind: 'info' })
  // In a room, the next song is the host's: nothing is on its way any more.
  if (held) return usePlayer.setState({ awaitedId: -1 })
  moveOn(hold, back)
}

/** The song Previous goes to from one that can't play. Null: nothing before it plays. */
function songBefore(): number | null {
  const { order, index, repeat, list, skipLong } = usePlayer.getState()
  return nextIndex(order, index, -1, repeat, false, (j) => passOver(list[j], skipLong) || failedRun.has(list[j].id))
}

/** The next song, by hand (Repeat one would come back to the same), or the one before if Previous led here (`back`); `hold`: it waits, paused. */
function moveOn(hold: boolean, back: boolean) {
  const p = usePlayer.getState()
  const before = back ? songBefore() : null
  if (before !== null) return void p.playAt(before, undefined, { hold, back: true })
  if (!hold) return p.step(1)
  const next = nextUp(p, false)
  if (next !== null) void p.playAt(next, undefined, { hold })
}

/** The song is over: the queue goes on. Paused by hand as it ended (the pause fades, or is on its way to YouTube): the next one waits. */
function songEnded() {
  const p = usePlayer.getState()
  // A room, or Stop after this song: `step` starts nothing.
  if (!paused() || held || stopAtEnd) return p.step(1, true)
  // The pause called off what was on its way.
  if (lookingUp === seq || asking === seq) return
  const next = nextUp(p)
  if (next === null) return
  void p.playAt(next, undefined, { auto: true, hold: true })
  // Paused for a call: its end plays this one.
  if (p.callId === p.playId) usePlayer.setState((s) => ({ callId: s.playId }))
}
// Length of the playing video, ms (0 = not known yet). YouTube sends it once, as the video loads: kept for the song.
let videoMs = 0
let stuckTimer: ReturnType<typeof setTimeout> | undefined
// Play whose video the stuck check loaded again (once per play).
let reloaded = -1
// Play whose start Google refused (its "Sorry…" page, refused.js), -1 = none.
let refusedPlay = -1

/** In the tray, before a video loads: Chromium starts no new media load in a hidden page, even in an embed that played
 *  there before (Dec 2026: the next song waited for the window to open). Held `visible` until the music moves
 *  (background.rs); nothing when the window shows. */
const holdForNewVideo = () => void api.holdPage().catch(() => {})

// No network (Windows says so): a video that won't start isn't refused. Nothing is blocked or skipped; playback pauses
// and the song starts over in a new embed once the network is back (2026-10-30: a dropped Wi-Fi marked every song it
// reached as refused, for good, and skipped through the queue). playId waiting, -1 = none.
let offlineFor = -1
function waitForNetwork(playId: number) {
  clearTimeout(stuckTimer)
  // Paused already, by hand or on the video: nothing to wait for. Paused mid-song for the same network (pauseIfOffline): still
  // awaited.
  usePlayer.setState((s) => ({ playing: false, awaitedId: s.playing || s.awaitedId === playId ? playId : -1 }))
  const first = offlineFor < 0
  offlineFor = playId
  if (!first) return
  report('warn', 'playback', 'offline: waiting for the network to play again')
  useStore.getState().notify((phoneApp ? tr('No internet connection: the song starts again when your phone is back online.') : tr('No internet connection: the song starts again when your PC is back online.')), { kind: 'error' })
  const back = () => {
    window.removeEventListener('online', back)
    note('playback', 'network back: the song starts again')
    const id = offlineFor
    offlineFor = -1
    const p = usePlayer.getState()
    // Moved on (another song, a local file) or paused by hand meanwhile: nothing to start again.
    if (p.playId !== id || p.now?.via !== 'youtube' || (!p.playing && p.awaitedId !== id)) return
    pausedAt = 0
    // On its watch page: that one again. A new embed would find it still open, start nothing, and close it.
    if (p.now.youtubeId && watching(p.now.youtubeId)) {
      usePlayer.setState({ playing: true, awaitedId: -1, positionMs: p.startAt })
      return playOnWatchPage(p.now.youtubeId, p.startAt, 'the network is back')
    }
    // The embed born offline holds an error page: a new one (key), asked to play (playId arms the stuck check again).
    holdForNewVideo()
    usePlayer.setState((s) => ({ frameKey: Math.max(s.frameKey, s.tail?.key ?? 0) + 1, playId: s.playId + 1, positionMs: 0, playing: true }))
  }
  window.addEventListener('online', back)
}

// A video that started, then waits for data (state 3) this long with the network gone: paused where it is, played on
// once the network is back (Dec 2026, a phone: half a song loaded, the bar ran on in silence).
const MID_SONG_WAIT_MS = 5_000
let bufferTimer: ReturnType<typeof setTimeout> | undefined

/** YouTube's word on buffering (state 3 or not), for the playing video. */
function followBuffering(buffering: boolean) {
  const p = usePlayer.getState()
  if (buffering !== (p.bufferingId === p.playId)) usePlayer.setState({ bufferingId: buffering ? p.playId : -1 })
  clearTimeout(bufferTimer)
  // Its start is the stuck check's (watchForStuck): only a video that played some of itself.
  if (buffering && p.playing && p.positionMs > p.startAt + 1_000) bufferTimer = setTimeout(() => pauseIfOffline(p.playId), MID_SONG_WAIT_MS)
}

function pauseIfOffline(playId: number) {
  const p = usePlayer.getState()
  if (p.playId !== playId || p.bufferingId !== playId || !p.playing || !offline()) return
  report('warn', 'playback', 'offline mid-song: paused until the network is back')
  p.setPlaying(false)
  usePlayer.setState({ awaitedId: playId })
  useStore.getState().notify(phoneApp ? tr('No internet connection: the song starts again when your phone is back online.') : tr('No internet connection: the song starts again when your PC is back online.'), { kind: 'error' })
  const back = () => {
    window.removeEventListener('online', back)
    const now = usePlayer.getState()
    // Moved on, played or paused by hand meanwhile: nothing to do.
    if (now.playId !== playId || now.playing || now.awaitedId !== playId) return
    note('playback', 'network back: the song goes on')
    now.setPlaying(true)
  }
  window.addEventListener('online', back)
}

function watchForStuck(playId: number, wait = 6_000) {
  // Once a play: a reload (stuck, refused) keeps the first ask.
  if (soundFrom?.playId !== playId) soundFrom = { playId, at: performance.now(), auto: reachedAuto }
  clearTimeout(stuckTimer)
  ytState = undefined
  heard = false
  let waits = 2
  const check = () => {
    const p = usePlayer.getState()
    const id = p.now?.via === 'youtube' ? p.now.youtubeId : undefined
    // Moved on, paused by the user (or restored paused), started, or paused there: nothing stuck.
    if (p.playId !== playId || p.hold || pausedAt || !id || p.positionMs > p.startAt || ytState === 1 || ytState === 2) return
    // Slow network: give it longer, twice (2026-11-01: a video buffering for good stayed black, waited on forever).
    if (ytState === 3 && waits-- > 0) return void (stuckTimer = setTimeout(check, 10_000))
    if (offline()) return waitForNetwork(playId)
    if (!watching(id)) {
      // As often a stall as a refusal: skipped away and back, the song played (2026-11-01). Loaded again once first.
      if (reloaded !== playId) return reload(id, playId, 'the video never started', ytState === undefined ? 'no report' : `state ${ytState}`)
      // Silent embed: never blocked for it (it was, for good, and the queue skipped), watched until it answers.
      if (!heard) return void (stuckTimer = setTimeout(check, 10_000))
      // Google limits this network: the video isn't to blame, and its watch page is Google's too.
      if (refusedPlay === playId) return tooMany()
      // A phone has no watch page to try it in, and its stalls (an app sent to the background as the video loads) look
      // like this: blocked there, the song was skipped for good (Dec 2026 log). Another upload this time only. The same on
      // Linux: WebKitGTK leaves some videos unstarted that the embed plays elsewhere (why: not known yet).
      if (linuxApp) stalled.add(id)
      else if (!phoneApp) block(id)
      return playOnWatchPage(id, 0, `stuck after a reload, ${ytState === undefined ? 'no state' : `state ${ytState}`}`)
    }
    // Opened before the network came back: the page failed, not the video.
    if (pageOffline === playId) return playOnWatchPage(id, p.startAt, 'its page was opened offline')
    void tryOtherUpload(id, tr('This video can’t play in apps'), 'the watch page never started')
  }
  stuckTimer = setTimeout(check, wait)
}

/** The video that never started, into the same embed again (what a skip away and back did), watched again. `why` and
 *  `detail`: the diagnostics line. */
function reload(video: string, playId: number, why: string, detail: string) {
  reloaded = playId
  report('info', 'playback', `youtube: ${why}, loading it again`, detail)
  ytFresh = true
  usePlayer.getState().applyVolume(true)
  ytPost(frame, 'command', 'loadVideoById', [video, usePlayer.getState().startAt / 1000])
  watchForStuck(playId)
}

/** Google refused the player's request (its "Sorry…" page while it limits this network): the embed would wait, black,
 *  for good. Loaded again at once, as a skip away and back did; refused again: stopped and said. Paused as it loaded:
 *  loaded again when played (toggle). */
function refused(status: number) {
  const p = usePlayer.getState()
  const id = p.now?.via === 'youtube' ? p.now.youtubeId : undefined
  // A late answer to an older request (started since, moved on, on the watch page): nothing stuck.
  if (!id || watching(id) || p.positionMs > p.startAt || ytState === 1 || ytState === 2) return
  const again = refusedPlay === p.playId || reloaded === p.playId
  refusedPlay = p.playId
  if (p.hold || pausedAt) return void clearTimeout(stuckTimer)
  if (again) return tooMany(`status ${status}`)
  reload(id, p.playId, 'Google refused the video', `status ${status}`)
}

/** Refused again: stopped and said. Nothing more asked of Google for now: no other upload searched, no watch page. */
function tooMany(detail?: string) {
  clearTimeout(stuckTimer)
  report('warn', 'playback', 'youtube: Google refused the video again, stopped', detail)
  useStore.getState().notify(`YouTube: ${tr('Too many requests for now: wait a few minutes, then try again.')}`, { kind: 'error' })
  usePlayer.setState({ playing: false })
}

// The search for another upload now running (play and video): a refused video may be reported again meanwhile.
let searching = ''

/** `why` = the notice's words; `cause` = the same in English for the diagnostics log (no title, no name). */
async function tryOtherUpload(failed: string, why: string, cause: string) {
  // Offline, nothing can be told about the video (waitForNetwork).
  if (offline()) return waitForNetwork(usePlayer.getState().playId)
  // Said before the search: one already running, or a song left meanwhile, ends here without its own line.
  note('playback', `youtube: ${cause}`)
  unplayable.add(failed)
  closeWatch()
  // The recap's song: never searched for (searches count against the user's address), the story goes on silent.
  if (useSample.getState().by === 'recap') {
    clearTimeout(stuckTimer)
    return void usePlayer.setState({ playing: false })
  }
  const song = nowTrack()
  if (!song) {
    // Nothing to search with (its song is gone): counted failed, the queue moves on, never left at 0:00.
    const { now, list, index } = usePlayer.getState()
    return now && skipFailed(list[index]?.id, why, cause)
  }
  const mine = seq
  if (others?.trackId !== song.id) {
    const search = `${mine} ${failed}`
    if (searching === search) return
    searching = search
    // The song itself is sent: one from a search or a recommendation isn't in the library.
    const ids = await api.alternativeVideos(song, [...blocked]).catch(() => [])
    searching = ''
    if (mine !== seq) return
    others = { trackId: song.id, ids }
  }
  const next = others.ids.find((v) => !unplayable.has(v))
  const { notify } = useStore.getState()
  if (next) {
    note('playback', `youtube: ${cause}, trying another upload`)
    notify(tr('{why}: playing another upload of the song', { why }))
    // Same embed: the frame loads the new id (loadVideoById).
    holdForNewVideo()
    // Paused during the search: it loads, and waits.
    return usePlayer.setState((s) => (s.now ? { now: { ...s.now, youtubeId: next }, playId: s.playId + 1, positionMs: 0, playing: !paused(), hold: paused() } : {}))
  }
  // Nothing else plays this song: its stalled video (the original too, when its replacement failed) is tried again next time.
  stalled.delete(failed)
  if (song.ids.youtube) stalled.delete(song.ids.youtube)
  skipFailed(song.id, why, cause)
}

/** No video left for the song that plays: the next one, or a stop once none in the queue can play. */
function skipFailed(trackId: number | undefined, why: string, cause: string) {
  if (trackId !== undefined) failedRun.add(trackId)
  const p = usePlayer.getState()
  const { notify } = useStore.getState()
  // Whole queue failed in a row: stop once, repeat would loop over it forever (2026-10-28: ~80 songs a second).
  if (p.order.every((j) => failedRun.has(p.list[j].id) || passOver(p.list[j], p.skipLong))) {
    failedRun.clear()
    // Last song's stuck check (10 s) would start the queue again.
    clearTimeout(stuckTimer)
    report('warn', 'playback', `youtube: ${cause}, and no song in the queue can play: stopped`)
    notify(tr('No song in the queue can play here: stopped'), { kind: 'error' })
    return usePlayer.setState({ playing: false })
  }
  report('warn', 'playback', `youtube: ${cause}, no other upload found: skipped`)
  notify(tr('{why}, and no other upload was found: skipped', { why }), { kind: 'error' })
  moveOn(paused(), wentBack)
}

/** Where the queue now playing was started, for the play it records. */
function queueSource() {
  const { fromKind, from, fromId } = usePlayer.getState()
  return playSource(fromKind, from, fromId)
}

/** Song `i` moved by hand; dropped where it was, nothing changes. */
const movedTo = (p: PlayerState, i: number, order: number[]) => (order.every((other, k) => other === p.order[k]) ? {} : { order, arranged: [...p.arranged, i] })

// The toast that offers the last queue back.
let queueOffer: number | undefined
/** The queue it was offered over is gone: Undo would drop the one that plays now. */
function withdrawQueueOffer() {
  if (queueOffer !== undefined) useStore.getState().dismissToast(queueOffer)
  queueOffer = undefined
}

/** Another queue is about to play: a toast gives this one back if songs still to come were queued or arranged by hand (`madeByHand`).
 *  The last one replaced only: its toast takes the place of the one before. */
function offerQueueBack() {
  withdrawQueueOffer()
  const p = usePlayer.getState()
  const { now, list, index, order, added, arranged, shuffle, repeat, playing, from, fromKind, fromId, radio, dj } = p
  if (!now?.trackId || !madeByHand(order, index, added, arranged)) return
  const place = placeIn(p)
  const chosen = [...picks]
  const why = usePickWhy.getState()
  const back = () => {
    if (held) return held()
    markPicks([])
    markPicks(chosen)
    usePickWhy.setState(why, true)
    usePlayer.getState().resume({ list, index, order, added, arranged, shuffle, repeat, ...place, paused: !playing, from, fromKind, fromId })
    usePlayer.setState({ radio, dj })
  }
  queueOffer = useStore.getState().notify(tr('Your queue was replaced'), { kind: 'info', action: { label: tr('Undo'), run: back } })
}

/** The page a queue is played from, for Up next's "Then from …" and Now Playing's "From …". */
function contextName() {
  const { view, playlists } = useStore.getState()
  const c = contextOf(view, playlists, { songs: tr('Songs') })
  return { from: c?.from, fromKind: c?.kind, fromId: c?.id }
}

export const usePlayer = create<PlayerState>((set, get) => ({
  playing: false,
  positionMs: 0,
  durationMs: null,
  volume: 1,
  list: [],
  index: 0,
  order: [],
  added: [],
  arranged: [],
  radio: false,
  shuffle: false,
  repeat: 'off',
  fade: NO_FADE,
  skipLong: 0,
  gaplessAlbums: true,
  sweetFades: false,
  smartShuffle: true,
  shuffleVariety: 'balanced',
  earlyEnds: true,
  skipSilence: false,
  normalise: false,
  albumGain: false,
  skipNonMusic: false,
  songShape: false,
  fadeIn: 0,
  startAt: 0,
  fadeFrom: 0,
  playId: 0,
  bufferingId: -1,
  awaitedId: -1,
  callId: -1,
  callAsked: false,
  hold: false,
  tail: null,
  frameKey: 0,
  upcoming: [],
  full: false,
  setFull: (full) => set({ full }),

  playTracks(list, index, via, shuffle = get().shuffle, start) {
    if (held) return held()
    const i = list.findIndex((t, j) => j >= index && canPlay(t))
    if (i < 0) return
    offerQueueBack()
    markPicks([])
    set({ list, shuffle, order: shuffleOrder(get(), list, i, shuffle), added: [], arranged: [], ...(start?.source ?? contextName()), radio: false, dj: undefined })
    void get().playAt(i, i === index ? via : undefined, { from: i === index ? start?.ms : 0 })
  },

  enqueue(tracks, next, mine = true) {
    if (held) return held()
    const { list, order, index, now, added } = get()
    if (!now?.trackId) return get().playTracks(tracks, 0)
    const fresh = tracks.map((_, k) => list.length + k)
    if (!mine) markPicks(tracks.map((t) => t.id))
    set({ list: [...list, ...tracks], order: queued(order, index, fresh, next, mine ? added : undefined), added: mine ? [...added, ...fresh] : added })
  },

  dequeue(gone) {
    const { order, index, arranged } = get()
    const out = new Set(typeof gone === 'number' ? [gone] : gone)
    const last = order.findLastIndex((i) => i !== index && out.has(i))
    if (last < 0) return
    const kept = order.filter((i) => i === index || !out.has(i))
    // The song that comes sooner, or the last one left.
    set({ order: kept, arranged: [...arranged, order[last + 1] ?? kept.at(-1)!] })
  },

  move(i, j) {
    set(movedTo(get(), i, moveInOrder(get().order, i, j)))
  },

  moveTo(i, at) {
    set(movedTo(get(), i, moveToSlot(get().order, i, at)))
  },

  enqueueAt(tracks, at) {
    if (held) return held()
    const { list, order, now } = get()
    if (!now?.trackId) return get().playTracks(tracks, 0)
    const fresh = tracks.map((_, k) => list.length + k)
    set({ list: [...list, ...tracks], order: insertAt(order, fresh, at), added: [...get().added, ...fresh] })
  },

  clearNext() {
    const { order, index } = get()
    set({ order: order.slice(0, order.indexOf(index) + 1) })
  },

  toggleShuffle() {
    const { shuffle, list, index, order, added } = get()
    // Songs removed from Up next stay out.
    const inQueue = new Set([...order, ...setAside()])
    const redone = shuffleOrder(get(), list, index, !shuffle).filter((i) => inQueue.has(i))
    set({ shuffle: !shuffle, order: keepQueued(redone, order, index, added) })
    shuffleToggled?.({ order, index })
  },

  cycleRepeat() {
    const repeat = ({ off: 'all', all: 'one', one: 'off' } as const)[get().repeat]
    set({ repeat })
  },

  resume({ list, index, order, added = [], arranged = [], shuffle, repeat, positionMs, via, paused = false, from, fromKind, fromId }) {
    withdrawQueueOffer()
    const valid = fitsList(order, index, list.length)
    // Queued songs come back with their order (session.ts); a rebuilt order makes them part of the list again.
    set({ list, shuffle, repeat, order: valid ? order : shuffleOrder(get(), list, index, shuffle), added: valid ? added : [], arranged: valid ? arranged : [], from, fromKind, fromId })
    void get().playAt(index, via, { from: positionMs, hold: paused })
  },

  async playAt(index, via, { auto = false, from = 0, hold = false, back = false } = {}) {
    const { list } = get()
    // No such place in the queue: nothing was asked for, what plays goes on.
    if (!list[index]) return
    // Fresh row: sources may have changed since the queue was built (Find versions).
    const t = fresh(list[index])
    // The source asked for is gone (a file deleted since the last session): the best one left.
    if (via && !vias(t).includes(via)) via = undefined
    // No way in full: YouTube is asked before settling for a preview.
    if (!via && findable(t)) return lookUp(index, t, { auto, from, hold, back })
    const how = via ?? vias(t)[0]
    if (!how) {
      // The queue's copy may still name a source: with the row as it is now, the queue passes over it from here on.
      set({ index, list: list.map((x, j) => (j === index ? t : x)) })
      return passUnplayable(t, hold, back)
    }
    // It would have been looked up, but YouTube refused a lookup lately.
    if (!via && how === 'preview' && Date.now() < findOff && toFind(t, notFoundSet())) note('playback', 'youtube: lookups paused, preview played')
    const mine = ++seq
    resting = !get().playing && !pauseFading
    run = []
    reachedAuto = auto
    // The last song's pause isn't this one's.
    pausedAt = 0
    rested = false
    if (pauseFading) stopRamp()
    // Watch page belongs to one video: anything else plays elsewhere.
    if (how !== 'youtube') closeWatch()
    // A catalog song: no history (not in the library), only this session's verdict (its skip steers the picks).
    startListen(t.id, t.durationMs, isRemote(t), queueSource)
    const base: NowPlaying = { title: t.title, artist: t.artist, trackId: t.id, via: how }
    // A part of a split video starts where it does; times stay the video's, so its length is the video's (known once
    // the same video plays on, else from YouTube's first report: a part's own length would end it at once).
    const part = partOf(list[index])
    // Preview: 30 s from Apple, no resume point.
    const start = how === 'preview' ? 0 : Math.max(from, part?.startMs ?? 0)
    const length = part ? (get().now?.youtubeId === t.ids.youtube ? get().durationMs : null) : t.durationMs
    // Folded into another row since it was queued: the queue names that one from here on.
    if (t.id !== list[index].id) set({ list: list.map((x, j) => (j === index ? t : x)) })
    set({ index, playId: get().playId + 1, playing: !hold, hold, positionMs: start, startAt: start, fadeFrom: 0, durationMs: length, upcoming: [], tail: how === 'youtube' ? stopTail(get().tail) : null, fadeIn: auto ? (albumGoesOnAt(get(), index) ? 0 : fadeInFor(get(), t)) : get().fade.skip ? Math.min(get().fade.in, PICK_IN_S) : 0 })
    wentBack = back
    sent = -1
    useSponsor.setState({ video: undefined, segs: [] })
    parts = { playId: get().playId, prev: start / 1000, done: new Set() }

    if (how === 'youtube') {
      // Unconditional: engine may hold a paused item the store forgot (reload).
      send({ type: 'stop' })
      // Can't play here at all (seen this session): straight to the upload that worked.
      const video = unplayable.has(t.ids.youtube!) && others?.trackId === t.id ? (others.ids.find((v) => !unplayable.has(v)) ?? t.ids.youtube!) : t.ids.youtube!
      if (watching() && !watching(video)) closeWatch()
      // Same video (repeat one): the embed stays mounted, so rewind it.
      if (get().now?.youtubeId === video) {
        yt('seekTo', start / 1000, true)
        yt('playVideo')
      } else videoMs = 0
      ytFresh = true
      holdForNewVideo()
      set({ now: { ...base, youtubeId: video } })
      prepareNext()
      if (get().skipNonMusic && !isUndone(video)) loadParts(video, get().playId)
      // Fade in starts silent: volume set before the embed loads the next video (it keeps the last one).
      get().applyVolume(true)
      // Refused by the embed before: its watch page at once.
      if (blocked.has(video) && !watching(video)) playOnWatchPage(video, start, 'already blocked')
      else if (stalled.has(video)) playOnWatchPage(video, start, 'never started earlier')
      // Not known yet: oEmbed says whether its owner turned embedding off, for this one and the next ones (Rust caches
      // it a day), so the switch doesn't wait for the embed to fail. Late answer for a song gone: only remembered.
      const playId = get().playId
      const ahead = list.slice(index + 1, index + 3).flatMap((x) => (x.ids.youtube ? [x.ids.youtube] : []))
      const ask = [...(blocked.has(video) ? [] : [video]), ...ahead.filter((v) => !blocked.has(v))]
      if (ask.length)
        void api
          .embedRefused(ask)
          .then((refused) => {
            refused.forEach(block)
            // The next songs too: later they only say "already blocked".
            if (refused.length) note('playback', 'youtube: the embed check refused a video, remembered')
            const p = get()
            if (refused.includes(video) && p.playId === playId && p.now?.youtubeId === video && !watching(video)) playOnWatchPage(video, p.positionMs, 'embed check')
          })
          .catch(() => {})
      return
    }
    if (isNative(how)) {
      // Consecutive local and server tracks go to the engine as one run: gapless between them.
      // The first by its row as it is now: the queue's copy may predate the file.
      const pathsOf = (indexes: number[]) => indexes.map((i, k) => (k === 0 ? nativePath(t, how) : nativePath(get().list[i], vias(get().list[i])[0]))!)
      // Skip silence, Volume normalisation: the engine learns where the music starts and how loud each file is before
      // the song plays (cached, or tags). An answer not there in time doesn't hold the song: the engine seeks past the
      // silence when it comes late, and brings a late loudness in without a jump.
      if (get().skipSilence || get().normalise) {
        measuring = mine
        // The first song of all: there at once, or a pause meanwhile finds nothing to pause.
        if (!get().now) set({ now: base })
        await Promise.race([prepareLocal(runFrom(get(), index), pathsOf(runFrom(get(), index))), new Promise((done) => setTimeout(done, SILENCE_WAIT_MS))])
        if (mine !== seq) return
        measuring = -1
      }
      // Up next may have changed meanwhile.
      run = runFrom(get(), index)
      const paths = pathsOf(run)
      send({ type: 'play', paths, run: ++engineRun })
      // Where it stands now: sent elsewhere while it was measured (`seek`).
      const place = Math.max(0, Math.round(get().positionMs))
      if (place) send({ type: 'seek', ms: place })
      if (paused()) pauseEngine()
      set({ now: { ...base, path: paths[0] } })
      if (run.length < PREPARED) prepareNext()
      return get().applyVolume(true)
    }
    // Preview: silence while it downloads (Rust side, memory only).
    const asked = ++engineRun
    send({ type: 'stop' })
    set({ now: base, durationMs: 30_000 })
    try {
      const page = await api.playPreview(t.ids.apple!, region(), get().normalise, asked)
      if (mine === seq) {
        // A preview starts as it lands.
        if (paused()) pauseEngine()
        return set({ now: { ...base, page } })
      }
      // User moved on meanwhile: our preview replaced their choice in the engine, so replay it.
      const cur = get().now
      if (cur?.via === 'youtube' || lookingUp === seq) send({ type: 'stop' })
      else if (cur?.trackId) void get().playAt(get().index, placeIn(get()).via)
      else if (cur?.path) get().playFiles([cur.path, ...get().upcoming])
    } catch (e) {
      if (mine !== seq) return
      useStore.setState({ error: String(e) })
      // The engine holds nothing: Play asks again.
      endedOn = get().playId
      set({ playing: false })
    }
  },

  playFiles(paths) {
    offerQueueBack()
    seq++
    run = []
    pausedAt = 0
    if (pauseFading) stopRamp()
    closeWatch()
    startListen(undefined, null)
    send({ type: 'play', paths, run: ++engineRun })
    send({ type: 'volume', value: get().volume })
    // Clearing youtubeId unmounts embed.
    set({ now: { title: fileTitle(paths[0]), artist: tr('Local file'), path: paths[0], via: 'local' }, playId: get().playId + 1, list: [], order: [], index: 0, playing: true, hold: false, positionMs: 0, durationMs: null, fadeIn: 0, startAt: 0, fadeFrom: 0 })
  },

  toggle() {
    const { now, playing, fade, playId, callId } = get()
    if (!now) return
    if (waitsForCall(get()) || (!playing && callId === playId && Date.now() < pauseMeantUntil)) return get().pauseNow()
    // The engine's run is over (the sleep timer, the end of the queue, a server that didn't answer): it holds nothing, so
    // Play gives it the song again, from its start if it had ended.
    if (!playing && endedOn === get().playId) {
      if (!now.trackId) return get().playFiles([now.path!])
      const { positionMs, durationMs } = get()
      return void get().playAt(get().index, now.via, { from: durationMs && positionMs > durationMs - 1000 ? 0 : positionMs })
    }
    // Timed from this press, not from when it was loaded paused (a song restored at launch).
    if (!playing) soundFrom = null
    set({ hold: false })
    const pause = () => {
      if (now.via === 'youtube') yt(playing ? 'pauseVideo' : 'playVideo')
      else toggleEngine()
    }
    set({ playing: !playing, awaitedId: -1, callId: -1, ...(playing && { tail: stopTail(get().tail) }) })
    pausedAt = playing ? Date.now() : 0
    rested = false
    // Played before its video started (restored paused, paused as it loaded): watched again. Refused by Google
    // meanwhile: loaded again now, the press asks for it.
    if (!playing && now.via === 'youtube' && get().positionMs <= get().startAt) {
      if (refusedPlay === get().playId && now.youtubeId && !watching(now.youtubeId)) reload(now.youtubeId, get().playId, 'played after a refusal', 'by the user')
      // Restored paused before the network was there.
      else if (pageOffline === get().playId && now.youtubeId && watching(now.youtubeId) && !offline()) playOnWatchPage(now.youtubeId, get().startAt, 'its page was opened offline')
      else watchForStuck(get().playId)
    }
    // Fade on pause: down (from where a running fade, the sleep timer's, has got to), then pause. On play: play silent,
    // then up.
    // Played while a pause fades: nothing was paused yet, the volume comes back up from where it got to.
    const from = gainNow
    if (!playing && pauseFading) return ramp((t) => from + (1 - from) * t, fade.pause)
    if (!fade.pause) return pause()
    if (playing) {
      ramp((t) => from * (1 - t), fade.pause, pause)
      pauseFading = true
      return
    }
    gainNow = 0
    get().applyVolume(true)
    pause()
    ramp((t) => t, fade.pause)
  },

  setPlaying(on) {
    const { playing, awaitedId, callId, playId } = get()
    if (on && waitsForCall(get())) return
    if (on) pauseMeantUntil = 0
    if (playing !== on) get().toggle()
    // Stopped by hand while music is on its way (the next song looked up, the network, a call to end): it doesn't start by itself.
    else if (!on && (awaitedId === playId || callId === playId)) get().pauseNow()
  },

  pauseNow() {
    const { now, playing, awaitedId, playId } = get()
    // Music on its way (a lookup, similar songs, the network): called off, the late answer starts nothing. A room's song loads, paused.
    if (awaitedId === playId && !held) {
      seq++
      placeBack()
    }
    if (!now || !(playing || pauseFading)) {
      // A video that ended plays again when it is sent anywhere (the Stop shortcut, to its start): paused again.
      pausedAt = Date.now()
      if (ytState !== 2) rested = false
      return set({ awaitedId: -1, callId: -1 })
    }
    // A fade running (play's, the sleep timer's) stops here.
    stopRamp()
    set({ hold: false, playing: false, awaitedId: -1, callId: -1, tail: stopTail(get().tail) })
    pausedAt = Date.now()
    rested = false
    if (now.via === 'youtube') yt('pauseVideo')
    else toggleEngine()
    get().applyVolume(true)
  },

  sleep(ms) {
    // Silent, but music may be on its way (the network, the next song, a call to end): called off.
    if (!get().playing) return get().pauseNow()
    ramp((t) => (1 - t) ** 2, ms, () => get().pauseNow())
  },

  wake(ms) {
    ramp((t) => t * t, ms)
  },

  previewFade() {
    const f = get().fade
    ramp((t) => demoGain(t * demoLength(f), f), demoLength(f) * 1000)
  },

  seek(ms) {
    if (held) return held()
    for (const heard of seekListeners) heard(ms)
    const via = get().now?.via
    // YouTube starts a video sent elsewhere, unless it is paused midway (2).
    if (ytState !== 2) rested = false
    // A file still measured starts there (playAt): what plays is the song before.
    if (measuring === seq) return set({ positionMs: ms })
    if (via === 'youtube') yt('seekTo', ms / 1000, true)
    // Whole ms for the engine (a u64): a seek from the bar is a fraction (Dec 2026 log: "invalid type: floating point").
    else send({ type: 'seek', ms: Math.max(0, Math.round(ms)) })
    set({ positionMs: ms })
  },

  step(delta, auto = false) {
    // In a room: its next song comes from the host, not from here.
    if (held) return auto ? void set({ playing: false }) : held()
    // The song picked is being looked up: it plays next, not the one after it.
    if (auto && lookingUp === seq) return void set({ awaitedId: get().playId })
    if (auto && delta > 0 && stopAtEnd) {
      const f = stopAtEnd
      stopAtEnd = null
      set({ playing: false, awaitedId: -1 })
      return f()
    }
    if (auto && delta > 0 && beforeNext?.()) return
    const { now, list, index, order, repeat } = get()
    // Dropped files: their run is all there is.
    if (now && !now.trackId) {
      if (auto) return set({ playing: false })
      // All over (`toggle`): the last one again.
      if (delta < 0 && endedOn === get().playId) return get().playFiles([now.path!])
      // The engine plays the file it goes to, paused before or not.
      if (delta < 0 || get().upcoming.length) {
        pausedAt = 0
        if (pauseFading) stopRamp()
      }
      return void send({ type: delta > 0 ? 'next' : 'prev' })
    }
    const i = nextIndex(order, index, delta, repeat, auto, (j) => passOver(list[j], get().skipLong))
    const { tail, frameKey } = get()
    // Next to the song cued in the other embed (cueNext): that one takes over, its video loaded; this one waits.
    if (i !== null && !auto && now?.youtubeId && tail?.done && tail.cue && fresh(list[i]).ids.youtube === tail.videoId) {
      bindFrame(null)
      bindLiveFrame(null)
      void get().playAt(i, undefined, { auto })
      return void set({ tail: { key: frameKey, videoId: now.youtubeId, end: 0, done: true }, frameKey: tail.key })
    }
    if (i !== null) return void get().playAt(i, undefined, { auto, back: delta < 0 })
    if (delta <= 0) return
    // Up next ran out, by the song's end or by Next: similar songs (autoplay.ts).
    // Next used to restart the last song before it ever asked (a queue of one song, a .lmix, replayed itself).
    const stopped = () => {
      set({ awaitedId: -1 })
      // The last songs had nothing to play.
      placeBack()
      if (auto) return void set({ playing: false })
      // Next on the last song (Repeat off): it stops and waits at its start, like Stop. It used to only mark itself
      // paused while the sound went on.
      get().setPlaying(false)
      // A video that ended plays again when it is sent anywhere.
      if (now?.via === 'youtube' && overId === get().playId) return
      // A radio station is live: no start to go back to (the engine refuses the seek with an error).
      if (!list[get().index]?.ids.server?.startsWith('radio:')) get().seek(0)
    }
    // One ask at a time (a second Next waits for the first answer), and one per run-out: what it added must play, or
    // the old stop (songs all passed over or already queued never ask again in a loop).
    if (asking === seq) return auto ? void set({ awaitedId: get().playId }) : undefined
    // A sample plays alone: nothing is asked for after it.
    if (queueEnd && !again && !sampling()) {
      const mine = (asking = seq)
      set({ awaitedId: get().playId })
      // Whatever came (songs, none, an error): the next song if there is one now, else the stop above.
      const goOn = () => {
        // Something else was played meanwhile, or it was called off (pauseNow): the answer is of no use.
        if (mine !== seq) return
        asking = -1
        // The songs wait in Up next.
        if (pausedMeanwhile()) return placeBack()
        again = true
        try {
          get().step(1, auto)
        } finally {
          again = false
        }
      }
      return void queueEnd().then(goOn, goOn)
    }
    stopped()
  },

  setVolume(volume) {
    if (volume > 0.02) audible = volume
    set({ volume })
    get().applyVolume(true)
  },

  toggleMute() {
    const { volume } = get()
    // Taken here too: the volume kept from the last launch was put back without `setVolume`.
    if (volume > 0.02) audible = volume
    get().setVolume(volume > 0 ? 0 : audible)
  },

  applyVolume(force = false) {
    const { now, volume, positionMs, durationMs, fadeIn, fadeFrom } = get()
    const via = now?.via
    const value = Math.round(volume * fadeGain(positionMs, durationMs, { ...songFade(get()), in: fadeIn }, true, fadeFrom) * gainNow * (lowered && via !== 'youtube' ? LOWERED : 1) * 100) / 100
    if (!force && value === sent) return
    sent = value
    if (via === 'youtube') yt('setVolume', Math.round(value * 100))
    else send({ type: 'volume', value })
  },

  onYoutube(u) {
    // The engine is being given a song (playAt): the video before it has nothing more to say.
    if (measuring === seq || get().now?.via !== 'youtube') return
    heard = true
    const { now } = get()
    if (u.refused !== undefined) return refused(u.refused)
    // Watch page can't play it either (region, age, removed): another upload of the song, else the next song.
    if (u.unplayable !== undefined) {
      if (u.lost && now?.youtubeId) markBroken(now.youtubeId, u.unplayable)
      if (now?.trackId && now.youtubeId) return void tryOtherUpload(now.youtubeId, tr('This video can’t play here ({reason})', { reason: u.unplayable }), `unplayable on the watch page${u.code ? ` (${u.code})` : ''}`)
      useStore.getState().notify(tr('This video can’t play here ({reason}): skipped', { reason: u.unplayable }), { kind: 'error' })
      return get().step(1)
    }
    if (u.error !== undefined) {
      // Network gone mid-song (player error 5…): the video isn't to blame, nothing is blocked.
      if (offline()) return waitForNetwork(get().playId)
      // 100: removed. Another upload of the same song, else the next song.
      if (now?.trackId && now.youtubeId && u.error === 100) return void tryOtherUpload(now.youtubeId, tr('This video was removed'), 'removed (error 100)')
      // Any other refusal (101 / 150 embedding off, 152 / 153 player configuration, 5 player error…): same video from
      // its watch page, invisible switch. Refused there too: another upload, never a dead stop.
      if (now?.youtubeId && !watching(now.youtubeId)) {
        // A phone has no watch page: only the owner's "no embedding" (101, 150) is for good there; another error may pass.
        if (!phoneApp || u.error === 101 || u.error === 150) block(now.youtubeId)
        return playOnWatchPage(now.youtubeId, get().positionMs, `player error ${u.error}`, true)
      }
      if (now?.trackId && now.youtubeId) return void tryOtherUpload(now.youtubeId, tr('YouTube playback failed (error {code}).', { code: u.error }), `player error ${u.error}`)
      useStore.setState({ error: tr('YouTube playback failed (error {code}).', { code: u.error }) })
      return set({ playing: false })
    }
    if (ytFresh) {
      if (u.time === undefined || u.time * 1000 > get().startAt + 3000) {
        // Old video's last words: its time, duration and end don't count. Timed far from the new start, its state
        // neither (2026-11-01: its "playing" kept the stuck check off a new video that never started), nor its "paused",
        // sent as the new one loads.
        if (u.state === 0) return
        u = { ...u, time: undefined, duration: undefined, ...((u.time !== undefined || u.state === 2) && { state: undefined }) }
      } else ytFresh = false
    }
    if (u.state !== undefined) {
      ytState = u.state
      // -1, 5: loading, nothing heard yet.
      followBuffering(u.state === 3 || u.state === -1 || u.state === 5)
    }
    // 5: cued, restored paused.
    if (u.state === 2 || (u.state === 5 && get().hold)) rested = true
    if (u.state === 1 && !get().playing && playsByItself()) {
      if (!pauseFading) yt('pauseVideo')
      u = { ...u, state: undefined }
    }
    if (u.time !== undefined && u.time >= 5) cueNext()
    if (u.state === 1 && soundFrom?.playId === get().playId) {
      report('info', 'playback', `youtube: time to sound, ${soundFrom.auto ? 'after a song' : 'asked'}`, `${Math.round(performance.now() - soundFrom.at)} ms${globalThis.document?.hidden ? ', page hidden' : ''}`)
      soundFrom = null
    }
    // The song's own end (learned early end) is the length everywhere: fades, overlap, times shown.
    if (u.duration) videoMs = u.duration * 1000
    // A last part running to the video's end (an outro) is where the music ends, as a learned early end is.
    const cut = get().skipNonMusic && now?.youtubeId && !isUndone(now.youtubeId) && videoMs ? endCut(partsOf(now.youtubeId), videoMs / 1000) : null
    if (now?.youtubeId) offerEnd(now.youtubeId, cut)
    const songMs = videoMs && (get().earlyEnds || cut) ? songEnd(now?.youtubeId, videoMs) : videoMs
    // Played on the video itself: neither paused nor restored paused any more.
    const played = u.state === 1 && !get().playing
    if (played) pausedAt = 0
    set({
      // Only a video that plays, pauses or ends says so: one that loads (-1, 3, 5) is still asked to play.
      ...((u.state === 0 || u.state === 1 || u.state === 2) && { playing: u.state === 1 }),
      // Nothing is waited for any more, a pause there is a pause. Not a late word of a video that is over.
      ...(played && { hold: false, callId: -1, ...(overId !== get().playId && { awaitedId: -1 }) }),
      // Paused on the video itself (not the silence after a song that is over, `songOver`): what is on its way is too, and the song still fading out.
      ...(u.state === 2 && get().playing && overId !== get().playId && { awaitedId: -1, tail: stopTail(get().tail) }),
      ...(u.time !== undefined && { positionMs: u.time * 1000 }),
      ...((u.duration || cut) && { durationMs: songMs }),
    })
    // Over, then played again by hand: its next end counts.
    if (overId === get().playId && u.state !== 0 && u.time !== undefined && u.time * 1000 < (get().durationMs ?? Infinity) - 1000) overId = -1
    if (u.time !== undefined) {
      // Skip silence: this video's music starts later (learned by live.js): one seek past it, once per play, from the
      // start only (a resume or a seek back stays where it is).
      let time = u.time
      const lead = skipLeadId !== get().playId && get().skipSilence && now?.youtubeId && time < 1.5 && get().startAt === 0 && get().playing ? songStart(now.youtubeId) : 0
      if (lead > time + 1.5) {
        skipLeadId = get().playId
        yt('seekTo', lead, true)
        time = lead
        set({ positionMs: lead * 1000, fadeFrom: lead * 1000 })
      }
      skipPart(time, lead > 0 && time === lead)
      if (followPart(time * 1000)) return
      progress(time * 1000, videoMs || undefined)
      get().applyVolume()
      overlap()
      // Past the song's own end, silence left: over (unless the overlap just moved on). Checked at each report: the
      // length came once (2026-10-30: read from each report, an early end was only ever reached by the overlap).
      if (songMs < videoMs && time * 1000 >= songMs && get().now === now) return songOver()
    }
    // YouTube says an end twice (onStateChange, infoDelivery): once per play.
    if (u.state === 0 && overId !== get().playId) {
      overId = get().playId
      endListen(true)
      songEnded()
    }
  },

  onLocal(s) {
    if (s.error) useStore.setState({ error: s.error })
    const via = get().now?.via
    // A video plays, or a run left behind.
    if (via === 'youtube' || s.run !== engineRun) return
    let before: number | null = null
    const metBefore = refusedAhead.filter((song) => song.run === s.run)
    refusedAhead = metBefore
    for (const { path, why: words } of s.refused) {
      if (serverDown(words)) serverDownAt = Date.now()
      const why = withSong(path, words)
      // Met in advance, as another song plays: a word when its turn comes. (A preview has no path here, and nothing after it.)
      if (path !== get().now?.path && via !== 'preview') {
        refusedAhead = [...refusedAhead, { run: s.run, path, why }]
        continue
      }
      // Cut there: heard as far as it went, not to its end.
      endListen(false)
      if (via === 'local') sayRefused(why)
      else useStore.setState({ error: why })
      // The engine goes on to the song after it, the one Previous just left. A server that is down has none to try.
      if (!wentBack || serverDown(why) || !get().now?.trackId) continue
      failedRun.add(get().now!.trackId!)
      before = songBefore()
    }
    if (before !== null) return void get().playAt(before, undefined, { hold: paused(), back: true })
    // Of the song a measured one replaces, or its end said again.
    if (measuring === seq || endedOn === get().playId) return
    enginePaused = s.paused
    if (s.ended) {
      endedOn = get().playId
      endListen(true)
      const stops = via === 'server' && Date.now() - serverDownAt < SERVER_DOWN_MS
      // A song of the queue is tried again there, and said then.
      if (stops || !get().now?.trackId) sayPassed(refusedAhead)
      // Your music server off or refusing (the engine ended the run on it, said once): stopped here, not each next
      // song tried in turn. Play tries this one again.
      if (stops) {
        serverDownAt = 0
        return set({ playing: false })
      }
      return songEnded()
    }
    const { list, index, now } = get()
    // Gapless run moved on: follow it in the queue.
    const at = s.path && now?.trackId && run[0] === index ? run.findIndex((j) => playsFrom(list[j], s.path!)) : -1
    const moved = at > 0
    const i = moved ? run[at] : index
    // Up next changed as the engine was already moving on: the song it plays is the one after the last, the change comes after it.
    const late = at === 1 && nextUp(get()) !== i
    if (moved) sayPassed(refusedAhead.filter((song) => run.slice(1, at + 1).some((j) => playsFrom(list[j], song.path))))
    // Files from outside the library: one met as this file starts comes after it.
    else if (!now?.trackId && s.path && s.path !== now?.path) sayPassed(metBefore)
    if (moved) {
      run = run.slice(at)
      endListen(true)
      startListen(list[i].id, s.durationMs, false, queueSource)
      // The run moved on: the engine learns the silences and loudness of the songs now ahead of it.
      void prepareLocal(run)
    }
    // Skip silence: the engine says where the music of this file ends; from there it is a video with an early end.
    const skip = get().skipSilence
    const key = s.path ? `local:${s.path}` : undefined
    if (key) offerEnd(key, skip && s.trimEndMs ? s.trimEndMs / 1000 : null)
    const songMs = skip && s.durationMs ? songEnd(key, s.durationMs) : s.durationMs
    if (s.path) progress(s.positionMs, songMs)
    // Skip silence: the engine jumped past the silence while the fade in still runs: the fade in starts there.
    const was = get()
    const jumped = skip && !s.paused && was.fadeIn > 0 && s.path === was.now?.path && s.positionMs - was.positionMs > 300 && was.positionMs - was.fadeFrom < was.fadeIn * 1000
    // Reports come 4 times a second: what didn't change keeps its object, else Up next and Now Playing re-render each time
    // (2026-11-05 profile: Up next's whole list on every report).
    const upcoming = now?.trackId ? [] : s.upcoming
    set({
      // Paused by hand: the engine's word of before that may come after it.
      playing: !!s.path && !s.paused && !paused(),
      positionMs: s.positionMs,
      ...(jumped && { fadeFrom: s.positionMs }),
      upcoming: sameList(upcoming, was.upcoming) ? was.upcoming : upcoming,
      ...(songMs && { durationMs: songMs }),
      ...(late && { order: moveAfter(get().order, i, index) }),
      ...(moved && { index: i, playId: get().playId + 1, fadeIn: albumGoesOnAt(get(), i) ? 0 : get().fade.in, fadeFrom: skip && s.positionMs > 600 ? s.positionMs : 0, now: { title: list[i].title, artist: list[i].artist, trackId: list[i].id, via: viaOfPath(s.path!), path: s.path! } }),
      ...(s.path && !now?.trackId && s.path !== now?.path && { now: { title: fileTitle(s.path), artist: tr('Local file'), path: s.path, via: 'local' }, playId: get().playId + 1 }),
    })
    // An output plays again: the word about it goes. A bigger step is a seek, which needs no sound.
    const step = s.positionMs - was.positionMs
    if (!s.error && step > 0 && step < 1500 && outputFailed(useStore.getState().error ?? '')) useStore.setState({ error: undefined })
    if (s.path) get().applyVolume()
    // Past the music's end, silence left: over, as for a video (once per song).
    if (s.durationMs && songMs && songMs < s.durationMs && !s.paused && s.positionMs >= songMs && get().now?.path === s.path) songOver()
  },

}))

/**
 * YouTube → YouTube overlap (user's request 2026-10-26): as the fade out begins, the next song starts in a new embed
 * and the old one plays on as the tail (PlayerBar), fading out. Watch page, other sources, sleep timer: fade out, then in.
 * The next song carries on the album: no overlap, the song plays to its end (`songFade`).
 */
function overlap() {
  const p = usePlayer.getState()
  const { now, list, index } = p
  if (p.tail?.done === false || !p.playing || ytFresh || stopAtEnd || lookingUp === seq || now?.via !== 'youtube' || !now.youtubeId || watching() || !overlapDue(p.positionMs, p.durationMs, songFade(p))) return
  const i = nextUp(p)
  const next = i === null ? undefined : fresh(list[i])
  if (i === null || i === index || !next || vias(next)[0] !== 'youtube' || next.ids.youtube === now.youtubeId) return
  if (beforeNext?.()) return
  endListen(true)
  // Old embed plays on: commands meant for the new song go nowhere until its embed binds. Live settings too: the old
  // one keeps its gain through its fade out.
  bindFrame(null)
  bindLiveFrame(null)
  void p.playAt(i, undefined, { auto: true })
  // The stopped embed takes the next song into its running player; the first overlap makes it.
  usePlayer.setState({ tail: { key: p.frameKey, videoId: now.youtubeId, end: p.durationMs!, done: false }, frameKey: p.tail?.key ?? p.frameKey + 1 })
}

/**
 * Report of the other embed (PlayerBar): the overlap's tail, fading out to its song's end, then stopped there. Volume
 * to send it, if any. The end comes from the overlap: YouTube sends a video's length once, as it loads (2026-10-30: read
 * from each report, the tail never faded and played on at full volume under the next song). Stopped or cued and playing
 * anyway (YouTube ignores a stop while a video starts): 'stop' again. `key`: the reporting frame's; the store swaps the
 * two before the frames render again, so one that is the tail no more is not answered.
 */
export function tailReport(u: YtUpdate, key: number): number | 'stop' | undefined {
  const { tail, volume, fade } = usePlayer.getState()
  if (tail?.key !== key) return
  if (tail.done) return u.state === 1 ? 'stop' : undefined
  if (u.state === 0 || u.error !== undefined || (u.time !== undefined && u.time * 1000 >= tail.end)) return void usePlayer.setState({ tail: stopTail(tail) })
  if (u.time !== undefined) return Math.round(volume * fadeGain(u.time * 1000, tail.end, fade, false) * 100)
}

/** The other embed's report, answered to it: its fade out's volume, or stopped again. */
export function answerTail(frame: HTMLIFrameElement | null, u: YtUpdate, key: number) {
  const answer = tailReport(u, key)
  if (answer === 'stop') ytPost(frame, 'command', 'stopVideo')
  else if (answer !== undefined) ytPost(frame, 'command', 'setVolume', [answer])
}

// A new song, or its video: playAt counts the play before it sets what plays, so the video is watched once it's set.
// Watched on playId alone, the first YouTube song of a session (or after a file) never was (2026-10-30).
usePlayer.subscribe((s, prev) => {
  if (s.now?.via === 'youtube' && (s.playId !== prev.playId || s.now.youtubeId !== prev.now?.youtubeId)) watchForStuck(s.playId)
})

// SponsorBlock parts of the playing video (sponsor.ts): what this play has heard and skipped. A seek back into a part
// already skipped stays there (done); a play that began inside one (a resume) never skips it.
let parts = { playId: -1, prev: 0, done: new Set<number>() }
const partsOf = (video: string) => (useSponsor.getState().video === video ? useSponsor.getState().segs : [])

/** Asks for the parts of a video (cached in Rust, a week). A failure or a slow answer: no skip, the song plays on. */
function loadParts(video: string, playId: number) {
  void api
    .sponsorSegments(video)
    .then((list) => {
      if (usePlayer.getState().playId !== playId || !usePlayer.getState().skipNonMusic) return
      useSponsor.setState({ video, segs: list.map((s) => ({ startS: s.startS, endS: s.endS })) })
    })
    .catch(() => {})
}

/** The time of the playing video was heard: jump over the part playing just reached, with a notice that can undo it. */
function skipPart(time: number, own = false) {
  const p = usePlayer.getState()
  const video = p.now?.youtubeId
  if (parts.playId !== p.playId) parts = { playId: p.playId, prev: p.startAt / 1000, done: new Set() }
  const prev = parts.prev
  parts.prev = time
  if (!p.skipNonMusic || !video || isUndone(video)) return
  const segs = partsOf(video)
  // A seek into a part (not our own jump): the listener chose it, it stays.
  if (!own) landed(segs, time, prev).forEach((j) => parts.done.add(j))
  const i = toSkip(segs, time, prev, p.startAt / 1000, parts.done)
  if (i < 0) return
  parts.done.add(i)
  const { startS, endS } = segs[i]
  yt('seekTo', endS, true)
  parts.prev = endS
  // An intro skipped while the fade in still runs: the fade in starts where the music does.
  if (p.fadeIn > 0 && prev * 1000 - p.fadeFrom < p.fadeIn * 1000) usePlayer.setState({ fadeFrom: endS * 1000 })
  useStore.getState().notify(tr('Skipped a non-music part ({time})', { time: formatDuration((endS - startS) * 1000) }), {
    action: {
      label: tr('Undo'),
      run: () => {
        // Back to where the part starts, and this video is left alone from now on.
        rememberUndone(video)
        if (usePlayer.getState().now?.youtubeId === video) yt('seekTo', startS, true)
      },
    },
  })
}

// The engine's own pause state, from its last status (songOver pauses what plays on; the store's `playing` is already false then).
let enginePaused = false
// Your music server off or refusing: when the engine said so (its run ends a report or two later).
let serverDownAt = 0

// The songs the engine refused in advance, and the run they were in.
let refusedAhead: (Refused & { run: number })[] = []
/** A file's error starts with its path; a server's words name no song, and need none when they are about the server. */
function withSong(path: string, words: string) {
  const song = path.startsWith(SERVER_PATH) && !serverDown(words) ? usePlayer.getState().list.find((listed) => playsFrom(listed, path)) : undefined
  return song ? `“${song.title}”: ${words}` : words
}
const sayRefused = (why: string) => useStore.getState().notify(why, { kind: 'error' })
/** The turn of these came. */
function sayPassed(songs: typeof refusedAhead) {
  refusedAhead = refusedAhead.filter((song) => !songs.includes(song))
  for (const { why } of songs) sayRefused(why)
}
/** Is `path` (the engine's) this song's, its file or your music server's? */
const playsFrom = (song: LibraryTrack | undefined, path: string) => !!song && (song.ids.local === path || nativePath(song, 'server') === path)
// Play whose run the engine ended: it holds nothing any more.
let endedOn = -1
const SERVER_DOWN_MS = 5_000
const sameList = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((x, k) => x === b[k]))
// Play (playId) whose silent start was skipped: one seek per play, never a loop.
let skipLeadId = -1
// Play (playId) whose end was reached, its own or an early one: over once.
let overId = -1
/** The playing song is over before its video or file (silence left): on to the next, as at the video's own end. */
function songOver() {
  const p = usePlayer.getState()
  if (p.playId === overId) return
  overId = p.playId
  endListen(true)
  songEnded()
  // Nothing started (queue done, sleep timer, an update installing): the silence doesn't play on to end again.
  if (usePlayer.getState().playId === overId) {
    if (p.now?.via === 'youtube') yt('pauseVideo')
    // Paused by hand: done already, or at the end of its fade.
    else if (!enginePaused && !paused()) send({ type: 'toggle' })
  }
}

// Play (playId) that has reached its part: until then a report of the old place (a seek on its way) is not followed.
let settled = -1

/**
 * A video split by its chapters (videoParts.ts): the row follows the video's time. The music reaching the next part, or a
 * seek into another, takes that part's row with no new start (the same video plays on, no fade); past a part's end with
 * nothing of it after here (taken out of Up next), Repeat one, Stop after this song or a room's turn: over, as a song's
 * end. Its end is as exact as YouTube's reports of the time. True: the play moved on.
 */
function followPart(ms: number): boolean {
  const p = usePlayer.getState()
  const part = partOf(p.list[p.index])
  const video = p.now?.youtubeId
  if (!part || !video) return false
  const over = part.endMs !== null && ms >= part.endMs
  if (ms >= part.startMs && !over) {
    settled = p.playId
    return false
  }
  if (settled !== p.playId) return false
  const j = partIn(p.list, p.order, video, ms)
  const following = p.order[p.order.indexOf(p.index) + 1]
  if (j >= 0 && !(over && j === following && (stopAtEnd || beforeNext || p.repeat === 'one'))) {
    const t = p.list[j]
    usePlayer.setState({ index: j, playId: p.playId + 1, startAt: ms, fadeFrom: ms, fadeIn: 0, now: { ...p.now!, title: t.title, artist: t.artist, trackId: t.id } })
    settled = p.playId + 1
    return false
  }
  if (!over) return false
  songOver()
  return true
}

/**
 * The playing video's chapters came (chaptersLoad.ts, the setting on): its row becomes one row per part in Up next, the
 * playing part first. Once per video in the queue; a part, another video, or fewer than two chapters: nothing.
 */
export function splitIntoParts(video: string, chapters: readonly Chapter[]) {
  const p = usePlayer.getState()
  const t = p.list[p.index]
  if (!t || partOf(t) || t.ids.youtube !== video || p.now?.youtubeId !== video) return
  const rows = partRows(t, chapters, videoMs || p.durationMs || 0).map(remoteTrack)
  if (rows.length < 2) return
  const fresh = rows.slice(1).map((_, k) => p.list.length + k)
  const list = [...p.list, ...rows.slice(1)]
  list[p.index] = rows[0]
  usePlayer.setState({
    list,
    order: insertAt(p.order, fresh, p.order.indexOf(p.index) + 1),
    added: p.added.includes(p.index) ? [...p.added, ...fresh] : p.added,
    now: { ...p.now, title: rows[0].title, trackId: rows[0].id },
  })
  settled = p.playId
  // Further in than the first part (a resume): its row.
  followPart(p.positionMs)
}

// Early end heard (live.js, in the silence after the song): kept for the next plays. The overlap's tail stops; the
// playing song is over now. Its position checks the report is about this video (not one skipped from meanwhile).
onEndHeard((end, tail) => {
  const p = usePlayer.getState()
  if (!p.earlyEnds) return
  if (tail) {
    // One stopped already: its frame has nothing more to say, a preview's frame (add/SongPreview) has.
    if (!p.tail || p.tail.done) return
    rememberEnd(p.tail.videoId, end)
    return usePlayer.setState({ tail: stopTail(p.tail) })
  }
  if (p.now?.via !== 'youtube' || !p.now.youtubeId || p.positionMs < end * 1000) return
  rememberEnd(p.now.youtubeId, end)
  songOver()
})

// Anything that can change what comes next, whoever changed it.
usePlayer.subscribe((s, prev) => {
  if (s.order !== prev.order || s.index !== prev.index || s.list !== prev.list || s.repeat !== prev.repeat || s.skipLong !== prev.skipLong) endStaleRun()
})

// Skip silence on / off: the engine skips the starts it knows (and says where music ends) only when asked.
usePlayer.subscribe((s, prev) => {
  if (s.skipSilence !== prev.skipSilence) send({ type: 'skipSilence', on: s.skipSilence })
})

// Volume normalisation turned on: the engine learns how loud the songs of its run are, never asked while it was off.
usePlayer.subscribe((s, prev) => {
  if (s.normalise && !prev.normalise && isNative(s.now?.via)) void prepareLocal(run)
})

// Late start heard (live.js: 2 s or more of silence from the start, then music): kept for the next plays of the video,
// which seek past it once (below). Not for a video that began elsewhere (resume, a seek): live.js checks that.
onLeadHeard((lead) => {
  const p = usePlayer.getState()
  if (!p.skipSilence || p.now?.via !== 'youtube' || !p.now.youtubeId || p.startAt > 0) return
  rememberStart(p.now.youtubeId, Math.max(0, lead - 0.3))
})

// A song plays: earlier failures no longer in a row.
usePlayer.subscribe((s) => {
  if (s.positionMs <= s.startAt) return
  failedRun.clear()
  wentBack = false
})

// Length known once playing (some YouTube cards come without): too long, and the queue got here on its own = next. The
// queue keeps the length, so a second pass skips it before it starts (no endless loop on repeat).
usePlayer.subscribe((s, prev) => {
  const t = s.list[s.index]
  // A part's length is its own; the video's, learned here, is not its (videoParts.ts).
  if (!t || partOf(t) || s.now?.trackId !== t.id || s.playId !== prev.playId || prev.durationMs !== null || s.durationMs === null || !reachedAuto || s.repeat === 'one') return
  const known = { ...t, durationMs: s.durationMs }
  if (!passOver(known, s.skipLong)) return
  usePlayer.setState({ list: s.list.map((x, j) => (j === s.index ? known : x)) })
  songEnded()
})

/** Where the YouTube iframe should sit. Null = mini player. Moving the iframe in DOM would reload it. */
export const useVideoSlot = create<{ rect: DOMRect | null; hidden: boolean; fill: boolean; box: Box | null; set: (rect: DOMRect | null) => void }>((set, get) => ({
  rect: null,
  // Slot not 16:9 (sidebar): the video fills it, sides cut, like object-fit: cover.
  fill: false,
  // Picture inside the video's 16:9 frame (bars cut): the frame is enlarged and clipped to it. Now Playing only.
  box: null,
  // Now Playing in cover mode: video transparent (user's choice).
  hidden: false,
  set: (rect) => {
    const r = get().rect
    // Same box: skip (live slots report every frame).
    if (rect && r && rect.x === r.x && rect.y === r.y && rect.width === r.width && rect.height === r.height) return
    set({ rect })
  },
}))
