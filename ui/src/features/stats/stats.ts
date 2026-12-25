import type { LibraryTrack, Play } from '../../shared/api'
import { formatCount } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { primaryArtist } from '../library/filter'
import { leftMusic } from '../books/books'

export type Period = '4w' | '6m' | 'year' | 'all'

/** First instant of a period (local time), ms. All = 0. */
export function periodStart(period: Period, now = new Date()): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  if (period === '4w') d.setDate(d.getDate() - 27)
  else if (period === '6m') d.setMonth(d.getMonth() - 6)
  else if (period === 'year') d.setMonth(0, 1)
  else return 0
  return d.getTime()
}

/** "12 h 30 min", "45 min". */
export function hours(ms: number) {
  const min = Math.round(ms / 60_000)
  if (min < 60) return tr('{n} min', { n: min })
  const h = Math.floor(min / 60)
  return min % 60 ? tr('{h} h {m} min', { h: formatCount(h), m: min % 60 }) : tr('{n} h', { n: formatCount(h) })
}

/** A play counts as a listen like the library's play stats: finished, or 30 s heard. */
export const counts = (p: Play) => p.completed || p.listenedMs >= 30_000

export interface Ranked<T> {
  item: T
  listens: number
  ms: number
}

/** An artist first heard in the period; `firstPlay`: when, ms. */
export interface NewArtist extends Ranked<{ name: string; cover: LibraryTrack }> {
  firstPlay: number
}

export interface Stats {
  ms: number
  listens: number
  /** Songs and artists listened to (`counts`): one only skipped is in neither, nor in the rows or the new ones. */
  songs: number
  artists: number
  topSongs: Ranked<LibraryTrack>[]
  topArtists: Ranked<{ name: string; cover: LibraryTrack }>[]
  topAlbums: Ranked<{ album: string; artist: string; cover: LibraryTrack }>[]
  /** Time heard by hour of day (0–23) and weekday (0 = Monday), ms. */
  byHour: number[]
  byWeekday: number[]
  /** Time heard per bucket: days (4 weeks), weeks (6 months), else months; `starts` = each bucket's start, ms. */
  timeline: { starts: number[]; ms: number[] }
  /** Days in a row with a listen: the longest in the period, and the one running today. */
  bestStreak: number
  streak: number
  /** Artists first listened to in this period (none before it in the history). */
  newArtists: number
  /** The same artists, the longest listened first. */
  newArtistsRanked: NewArtist[]
  /** Something was listened to before the period: without any, every artist counts as new. */
  heardBefore: boolean
  /** Days with music, and the start of the one with the most (ms, null without any). */
  daysWithMusic: number
  biggestDayStart: number | null
}

const dayKey = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** A weekday's name, 0 = Monday (1 January 2024 was one). */
export const weekdayName = (weekday: number, language: string, style: 'long' | 'short' | 'narrow') => new Date(2024, 0, 1 + weekday).toLocaleDateString(language, { weekday: style })

function buckets(period: Period, from: number, first: number, now: Date): number[] {
  const starts: number[] = []
  const d = new Date(period === 'all' ? first : from)
  d.setHours(0, 0, 0, 0)
  if (period === '4w') {
    for (; d <= now; d.setDate(d.getDate() + 1)) starts.push(d.getTime())
  } else if (period === '6m') {
    // Weeks from Monday.
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    for (; d <= now; d.setDate(d.getDate() + 7)) starts.push(d.getTime())
  } else {
    d.setDate(1)
    for (; d <= now; d.setMonth(d.getMonth() + 1)) starts.push(d.getTime())
  }
  return starts
}

/** The plays that count as music: an audiobook's don't. */
export function musicPlays(history: Play[], tracks: LibraryTrack[]): Play[] {
  const books = new Set(tracks.filter(leftMusic).map((track) => track.id))
  return books.size ? history.filter((play) => !books.has(play.trackId)) : history
}

/** Listening stats of a period from the whole play history (oldest first) and the library. `range`: these dates instead
 *  ([from, to) in ms, a recap's month or year); the period then shapes the timeline only. */
export function statsOf(history: Play[], tracks: LibraryTrack[], period: Period, now = new Date(), range?: [number, number]): Stats {
  const [from, to] = range ?? [periodStart(period, now), Infinity]
  const byId = new Map(tracks.map((t) => [t.id, t]))
  const songs = new Map<number, Ranked<LibraryTrack>>()
  const artists = new Map<string, Ranked<{ name: string; cover: LibraryTrack }>>()
  const albums = new Map<string, Ranked<{ album: string; artist: string; cover: LibraryTrack }>>()
  const seenBefore = new Set<string>()
  const byHour = Array(24).fill(0) as number[]
  const byWeekday = Array(7).fill(0) as number[]
  const days = new Map<number, number>()
  // A day with music, a streak and the biggest day need something listened to, not only skipped through.
  const listenedDays = new Set<number>()
  const firstPlays = new Map<string, number>()
  let ms = 0
  let listens = 0
  const kept: Play[] = []
  // Audiobooks aren't listening to music: out of every number.
  for (const p of musicPlays(history, tracks)) {
    const at = p.startedAt * 1000
    if (at >= to) continue
    const t = byId.get(p.trackId)
    if (at < from) {
      if (t && counts(p)) seenBefore.add(primaryArtist(t.artist))
      continue
    }
    kept.push(p)
    ms += p.listenedMs
    const listen = counts(p)
    if (listen) {
      listens++
      listenedDays.add(dayKey(at))
    }
    const d = new Date(at)
    byHour[d.getHours()] += p.listenedMs
    byWeekday[(d.getDay() + 6) % 7] += p.listenedMs
    if (p.listenedMs > 0) days.set(dayKey(at), (days.get(dayKey(at)) ?? 0) + p.listenedMs)
    if (!t) continue
    const add = <T,>(m: Map<string | number, Ranked<T>>, key: string | number, item: T) => {
      const r = m.get(key) ?? { item, listens: 0, ms: 0 }
      r.ms += p.listenedMs
      if (listen) r.listens++
      m.set(key, r)
      return r
    }
    add(songs as Map<string | number, Ranked<LibraryTrack>>, t.id, t)
    const name = primaryArtist(t.artist)
    // The history is oldest first: the first seen is the first listen.
    if (listen && !firstPlays.has(name)) firstPlays.set(name, at)
    const a = add(artists as Map<string | number, Ranked<{ name: string; cover: LibraryTrack }>>, name, { name, cover: t })
    if (!a.item.cover.art && t.art) a.item.cover = t
    if (t.album) {
      const b = add(albums as Map<string | number, Ranked<{ album: string; artist: string; cover: LibraryTrack }>>, `${t.album}\u0000${name}`, { album: t.album, artist: name, cover: t })
      if (!b.item.cover.art && t.art) b.item.cover = t
    }
  }
  // A song, artist or album counts once listened to; its time keeps every second heard.
  const listened = <T,>(m: Map<unknown, Ranked<T>>) => [...m.values()].filter((r) => r.listens > 0)
  const rank = <T,>(m: Map<unknown, Ranked<T>>, n: number) => listened(m).sort((a, b) => b.listens - a.listens || b.ms - a.ms).slice(0, n)
  // Streaks: consecutive local days.
  const streakDays = [...listenedDays].sort((a, b) => a - b)
  let best = 0
  let run = 0
  let prev = 0
  for (const day of streakDays) {
    const next = new Date(prev)
    next.setDate(next.getDate() + 1)
    run = prev && next.getTime() === day ? run + 1 : 1
    best = Math.max(best, run)
    prev = day
  }
  let streak = 0
  const cursor = new Date(dayKey(now.getTime()))
  // Nothing yet today: yesterday's run still counts.
  if (!listenedDays.has(cursor.getTime())) cursor.setDate(cursor.getDate() - 1)
  while (listenedDays.has(cursor.getTime())) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  const starts = buckets(period, from, kept[0] ? kept[0].startedAt * 1000 : now.getTime(), now)
  const timeline = Array(starts.length).fill(0) as number[]
  for (const p of kept) {
    const i = starts.findLastIndex((s) => p.startedAt * 1000 >= s)
    if (i >= 0) timeline[i] += p.listenedMs
  }
  const heard = [...artists].filter(([, artist]) => artist.listens > 0)
  const newArtistsRanked = heard
    .filter(([name]) => !seenBefore.has(name))
    .map(([name, artist]) => ({ ...artist, firstPlay: firstPlays.get(name) ?? 0 }))
    .sort((a, b) => b.ms - a.ms || b.listens - a.listens)
  // A tie: the earliest day.
  const biggestDayStart = streakDays.reduce<number | null>((biggest, day) => (biggest === null || (days.get(day) ?? 0) > (days.get(biggest) ?? 0) ? day : biggest), null)
  return {
    ms,
    listens,
    songs: listened(songs).length,
    artists: heard.length,
    topSongs: rank(songs, 10),
    topArtists: rank(artists, 10).sort((a, b) => b.ms - a.ms),
    topAlbums: rank(albums, 6),
    byHour,
    byWeekday,
    timeline: { starts, ms: timeline },
    bestStreak: best,
    streak,
    newArtists: newArtistsRanked.length,
    newArtistsRanked,
    heardBefore: seenBefore.size > 0,
    daysWithMusic: listenedDays.size,
    biggestDayStart,
  }
}
