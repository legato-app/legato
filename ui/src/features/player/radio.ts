import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type YtmHome } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { songsThatFit } from '../library/fit'
import { radioName, radioQueue, radioSeeds, shuffled } from './radioMix'
import { K, type Taste } from './score'
import type { Candidate } from './similarRank'
import { playWhenReady } from './playWhenReady'
import { playPicks, remoteTrack, usePlayer } from './store'
import { crowdOf, fansOf, keptSeeds } from './crowd'
import { discoveryCandidates } from './discovery'
import { primaryArtist } from '../library/filter'
import { ownRow } from '../library/ownRow'
import type { PickWhy } from './pickWhy'
import { usePickWhy } from './pickWhyStore'
import { session } from './listens'
import { loadTaste, tasteFor, useTaste } from './taste'

/** The radios asked and not answered yet, by video: Next pressed meanwhile waits for the same answer (the app's cache only holds answers). */
const waiting = new Map<string, ReturnType<typeof api.ytmList>>()

/** A song's YouTube Music radio, the songs you have as your own rows: a rating, a "Never" or a skip on them counts, and none comes twice. */
async function radioOf(video: string, library: LibraryTrack[]) {
  let answer = waiting.get(video)
  if (!answer) {
    answer = api.ytmList({ type: 'radio', videoId: video, playlistId: `RDAMVM${video}` }).finally(() => waiting.delete(video))
    waiting.set(video, answer)
  }
  return (await answer).map((t) => ownRow(remoteTrack(t), library))
}

/**
 * Your taste as every pick made here reads it. Its `never` is the one place where "Never in mixes" and the artists you never want
 * hold; the Auto-DJ and focus sessions, made without a taste, pass the artists through `withoutBlocked`, the Mixes page in Rust.
 */
async function yourTaste(): Promise<Taste> {
  // The signals come from the taste store (loaded when idle; asked here only if it is still empty).
  if (!useTaste.getState().loaded) await loadTaste()
  return tasteFor(useStore.getState().stats, useTaste.getState().signals, useSettings.getState().settings.blockedArtists)
}

const keyOf = (t: LibraryTrack) => t.ids.youtube ?? `#${t.id}`

/**
 * Songs like `seed` (last first): YouTube Music's radio from the last one (the public one signed out), one request; refused or
 * empty, songs of your library that fit (today's mixes, same artists). Songs in `skip` (YouTube id or #library id) left out.
 */
export async function similarTo(seed: LibraryTrack[], skip: Set<string>, max: number): Promise<LibraryTrack[]> {
  const last = seed.at(-1)
  if (!last) return []
  const hide = useSettings.getState().settings.hideExplicit
  const { never } = await yourTaste()
  const fresh = (t: LibraryTrack) => !skip.has(keyOf(t)) && !(hide && t.explicit) && !never(t)
  const { tracks, stats } = useStore.getState()
  const video = last.ids.youtube
  if (video) {
    const radio = (await radioOf(video, tracks).catch(() => [])).filter(fresh)
    if (radio.length) return radio.slice(0, max)
  }
  const mixes = await api.mixes().catch(() => [])
  return songsThatFit(seed, tracks, { stats, mixes }, max * 2)
    .map((f) => f.track)
    .filter(fresh)
    .slice(0, max)
}

/** The radio plays, endless (autoplay.ts goes on with songs like the last few). */
function playRadio(list: LibraryTrack[], name: string | undefined) {
  // Its songs after the first are the app's picks: an early skip steers the rest of its artist (store.ts).
  playPicks(list, new Map(), 1)
  if (usePlayer.getState().list === list) nameRadio(name)
}

/** Up next and Now Playing say the queue is a radio, not the page it was started on. */
export const nameRadio = (name: string | undefined) => usePlayer.setState({ radio: true, fromKind: 'radio', fromId: undefined, from: name ? tr('{name} radio', { name }) : tr('Radio') })

/** Right-click › Start radio: the song, then songs like it. */
export const startRadio = (t: LibraryTrack) => playWhenReady(similarTo([t], new Set([keyOf(t)]), 30).then((more) => orNotice([t, ...more])), (list) => playRadio(list, t.title))

/** The songs, or none and a notice when nothing goes with the first. */
function orNotice(list: LibraryTrack[]): LibraryTrack[] {
  if (list.length > 1) return list
  useStore.getState().notify(tr('No similar songs found'))
  return []
}

/**
 * Radio from a set of songs (an album, an artist, a playlist, a selection): its most played song, then songs like its
 * most played ones, with its own songs mixed in, one in three.
 */
export async function startRadioFrom(songs: LibraryTrack[], name = radioName(songs)) {
  const { stats } = useStore.getState()
  const seeds = radioSeeds(songs, (t) => stats[t.id]?.[0] ?? 0)
  const lead = seeds.at(-1)
  if (!lead) return
  const queue = async () => {
    const more = await similarTo(seeds, new Set(songs.map(keyOf)), 30)
    // The song asked for leads, whoever sings it; what follows passes over blocked artists.
    const { never } = await yourTaste()
    return orNotice(more.length ? radioQueue(lead, more, shuffled(songs.filter((t) => t !== lead && !never(t)))) : [])
  }
  await playWhenReady(queue(), (list) => playRadio(list, name))
}

/** The local hour for the time-of-day signal, only once there are enough plays of history to read it from. */
const timeOfDay = (stats: Record<number, [plays: number, last: number, stars?: number] | undefined>) => (Object.values(stats).reduce((n, s) => n + (s?.[0] ?? 0), 0) >= K.timeOfDay.minPlays ? new Date().getHours() : undefined)

/** What a pick around `seeds` for `queue` is made from, nothing the queue holds: the library, the merged YouTube Music radios of the seeds, signed in or out (their votes and order count), your taste. At most one request per seed (3 for Up next's end, 1 for a mix), through the app's cache. */
async function around(queue: LibraryTrack[], seeds: LibraryTrack[], extra: (t: LibraryTrack) => Promise<Candidate[]> = async () => []) {
  const { settings } = useSettings.getState()
  const { tracks, stats } = useStore.getState()
  // A catalog song queued, then added to the library: its row is the same song.
  const queued = new Set(queue.map((t) => ownRow(t, tracks).id))
  const fresh = (t: LibraryTrack) => !queued.has(t.id) && !(settings.hideExplicit && t.explicit) && t.musicness !== 'notMusic'
  // The radios of the last songs, signed in or out (the public ones), merged: a song in several carries votes (crowd.ts).
  const radios = await crowdOf(seeds.flatMap((t) => (t.ids.youtube ? [t.ids.youtube] : [])), async (video) => (await radioOf(video, tracks)).filter(fresh))
  const extras = (await extra(seeds[0])).filter((c) => fresh(c.track))
  // The library last: of a song in both, the ranking keeps the first, the one with its place in the radio.
  const candidates: Candidate[] = [...radios, ...extras, ...tracks.filter(fresh).map((track) => ({ track }))]
  return { candidates, library: tracks, taste: await yourTaste(), variety: settings.similarVariety, hour: timeOfDay(stats) }
}

/**
 * The songs added when Up next runs out: ranked against the whole queue and what you rated and play (similarRank.ts),
 * scored by your taste with a dose of the new (docs/recommendation.md).
 */
export async function similarForQueue(list: LibraryTrack[], index: number, max: number): Promise<LibraryTrack[]> {
  const last = list[index]
  if (!last) return []
  const { candidates, library, taste, variety, hour } = await around(list, keptSeeds(list, index, 3, (t) => session.last.get(t.id) === -1))
  // Loaded when Up next runs out, not at launch.
  const { pickSimilar } = await import('./similarRank')
  const why = new Map<number, PickWhy>()
  const picks = pickSimilar(candidates, list, index, taste, variety, max, Math.random, library, hour, why)
  // Kept beside the earlier picks' reasons: Up next shows them under the songs.
  usePickWhy.setState((old) => ({ ...old, ...Object.fromEntries(why) }))
  return picks
}

/** Right-click › Start a mix from this song: 30 songs of its style laid out as an arc (songMix.ts, a chunk loaded here), named "<Title> mix". */
export async function startMix(seed: LibraryTrack) {
  // Where the seed is on YouTube: its artist's "Fans might also like", the top songs of 2 of them (crowd.ts); a refusal or none leaves the radio alone.
  const fans = async (t: LibraryTrack): Promise<Candidate[]> => {
    if (!t.ids.youtube) return []
    const page = await api.ytmArtist(primaryArtist(t.artist), [t.title], t.ids.youtube).catch(() => null)
    // Their pages by channel id (the carousel's): the exact artist, never a namesake found by a search.
    return fansOf(page?.related ?? [], async (id) => ((await api.ytmChannel(id))?.songs ?? []).map((s) => ownRow(remoteTrack(s), useStore.getState().tracks)))
  }
  const why = new Map<number, PickWhy>()
  const mix = async () => {
    const { candidates, library, taste, variety, hour } = await around([seed], [seed], fans)
    const { mixFromSong } = await import('./songMix')
    return orNotice(mixFromSong({ seed, candidates, taste, variety, rand: Math.random, library, hour, why }))
  }
  await playWhenReady(mix(), (list) => {
    // Its songs after the seed are the app's picks: an early skip steers the rest of its artist (store.ts).
    playPicks(list, why, 1)
    if (usePlayer.getState().list === list) usePlayer.setState({ from: tr('{title} mix', { title: seed.title }), fromKind: 'mix', fromId: undefined })
  })
}

/**
 * Home › New for you (signed in; slice 5 of docs/recommendation.md): 20 songs from what YouTube Music's Home shelves offer and the library does
 * not hold, ranked by our score against the songs you played last, with the explore dose; named "New for you".
 */
export async function startDiscovery(home: YtmHome) {
  const { settings } = useSettings.getState()
  const { tracks, stats, notify } = useStore.getState()
  const candidates = discoveryCandidates(home.shelves, tracks).filter((c) => !(settings.hideExplicit && c.track.explicit))
  // The queue the picks are made against: the last songs you played, most recent last (nothing played yet: none, the shelves' own order leads).
  const recent = tracks.filter((t) => (stats[t.id]?.[1] ?? 0) > 0).sort((a, b) => (stats[a.id]?.[1] ?? 0) - (stats[b.id]?.[1] ?? 0)).slice(-3)
  if (!candidates.length) return notify(tr('No similar songs found'))
  const why = new Map<number, PickWhy>()
  const { pickSimilar } = await import('./similarRank')
  const picks = pickSimilar(candidates, recent, recent.length - 1, await yourTaste(), settings.similarVariety, 20, Math.random, tracks, timeOfDay(stats), why)
  if (picks.length < 2) return notify(tr('No similar songs found'))
  playPicks(picks, why)
  if (usePlayer.getState().list === picks) usePlayer.setState({ from: tr('New for you'), fromKind: 'mix', fromId: undefined })
}
