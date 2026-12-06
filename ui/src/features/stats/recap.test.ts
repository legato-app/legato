import { describe, expect, it } from 'vitest'
import type { LibraryTrack, Play } from '../../shared/api'
import { useLang } from '../../shared/i18n/i18n'
import { mostPlayed, personalityOf, recapOf, recapSpans, spanRange } from './recap'
import { hourName, recapSlides, rowTitle } from './recapCards'
import { statsOf } from './stats'

const t = (id: number, title: string, artist: string, album: string | null = null): LibraryTrack => ({ id, added: id, addedAt: null, title, artist, album, durationMs: 200_000, isrc: null, ids: { youtube: `y${id}` } })
const tracks = [t(1, 'One More Time', 'Daft Punk', 'Discovery'), t(2, 'Nightcall', 'Kavinsky', 'OutRun'), t(3, 'Old', 'Old Band')]
// Half an hour heard, local time.
const play = (trackId: number, month: number, day: number, hour = 12, year = 2026): Play => ({ trackId, startedAt: Math.floor(new Date(year, month, day, hour).getTime() / 1000), listenedMs: 30 * 60_000, completed: true })

describe('recap', () => {
  it('spans a whole year or one month, local time', () => {
    expect(spanRange({ year: 2026, month: null }).map((t) => new Date(t))).toEqual([new Date(2026, 0, 1), new Date(2027, 0, 1)])
    expect(spanRange({ year: 2026, month: 11 }).map((t) => new Date(t))).toEqual([new Date(2026, 11, 1), new Date(2027, 0, 1)])
  })

  it('offers years and months with an hour of music, newest first', () => {
    const history = [play(3, 11, 30, 12, 2025), play(3, 11, 31, 12, 2025), play(1, 8, 1), play(1, 9, 2), play(1, 9, 3)]
    expect(recapSpans(history, tracks)).toEqual([
      { year: 2026, month: null },
      { year: 2026, month: 9 },
      { year: 2025, month: null },
      { year: 2025, month: 11 },
    ])
  })

  it('makes no recap of a month of audiobooks', () => {
    const book: LibraryTrack = { ...t(4, 'Chapter 1', 'Author'), audiobook: true, musicness: 'notMusic' }
    const history = [play(4, 8, 1), play(4, 8, 2), play(4, 8, 3), play(1, 9, 1), play(1, 9, 2)]
    expect(recapSpans(history, [...tracks, book])).toEqual([
      { year: 2026, month: null },
      { year: 2026, month: 9 },
    ])
  })

  it('counts like Stats over its dates and finds each month’s song', () => {
    const history = [play(3, 11, 31, 12, 2025), play(1, 0, 5), play(1, 0, 6), play(2, 0, 7), play(2, 2, 1, 23), play(2, 2, 2, 23)]
    const r = recapOf(history, tracks, { year: 2026, month: null })
    expect(r.stats.ms).toBe(5 * 30 * 60_000)
    // Old Band was last year's.
    expect(r.stats.newArtists).toBe(2)
    expect(r.months.map((m) => m?.item.id ?? null)).toEqual([1, null, 2, null, null, null, null, null, null, null, null, null])
    expect(r.topHour).toBe(12)
    expect(r.stats.topSongs).toEqual(statsOf(history, tracks, 'year', new Date(2026, 11, 31)).topSongs)
    const march = recapOf(history, tracks, { year: 2026, month: 2 })
    expect([march.stats.listens, march.months, march.topHour]).toEqual([2, [], 23])
  })

  it('keeps the biggest day, buckets a month by day and a year by month', () => {
    const history = [play(1, 2, 1, 9), play(1, 2, 2, 9), play(2, 2, 2, 23), play(2, 2, 2, 23)]
    const year = recapOf(history, tracks, { year: 2026, month: null })
    expect(year.stats.timeline.starts).toHaveLength(12)
    const day = year.biggestDay!
    expect(new Date(day.date)).toEqual(new Date(2026, 2, 2))
    expect([day.ms, day.listens, day.byHour[9], day.byHour[23]]).toEqual([3 * 30 * 60_000, 3, 30 * 60_000, 60 * 60_000])
    expect(day.songs.map((s) => [s.item.id, s.listens])).toEqual([
      [2, 2],
      [1, 1],
    ])
    expect([1, 2, 3].map((month) => recapOf(history, tracks, { year: 2026, month }).stats.timeline.starts.length)).toEqual([28, 31, 30])
    const empty = recapOf([], tracks, { year: 2026, month: 1 })
    expect([empty.biggestDay, empty.stats.timeline.ms]).toEqual([null, Array(28).fill(0)])
  })

  it('names a listening personality, the first rule that fits', () => {
    const none = statsOf([], tracks, 'all')
    const at = (hour: number) => Object.assign(Array(24).fill(0), { [hour]: 40 }) as number[]
    expect(personalityOf({ ...none, ms: 100, listens: 40, topSongs: [{ item: tracks[0], listens: 8, ms: 10 }] })).toEqual({ personality: 'onRepeat', share: 0.2 })
    expect(personalityOf({ ...none, ms: 100, listens: 10, topSongs: [{ item: tracks[0], listens: 8, ms: 10 }] }).personality).toBe('eclectic')
    expect(personalityOf({ ...none, ms: 100, topArtists: [{ item: { name: 'Daft Punk', cover: tracks[0] }, listens: 1, ms: 30 }] })).toEqual({ personality: 'loyal', share: 0.3 })
    expect(personalityOf({ ...none, ms: 100, artists: 10, newArtists: 6 }).personality).toBe('explorer')
    expect(personalityOf({ ...none, ms: 100, byHour: at(23) }).personality).toBe('nightOwl')
    expect(personalityOf({ ...none, ms: 100, byHour: at(7) }).personality).toBe('earlyBird')
    expect(personalityOf({ ...none, ms: 100, byHour: at(15) }).personality).toBe('eclectic')
    expect(personalityOf(none)).toEqual({ personality: 'eclectic', share: 0 })
  })

  it('ranks the playlists by the time heard from them in the span', () => {
    const from = (fromId: number | undefined, month: number, day: number, year = 2026): Play => ({ ...play(1, month, day, 12, year), fromKind: 'playlist', fromId })
    const history = [
      // Last year: out of the span.
      from(3, 11, 31, 2025),
      from(1, 0, 1),
      from(2, 0, 2),
      from(2, 0, 3),
      // A deleted playlist: its name, no id.
      { ...from(undefined, 0, 4), fromName: 'Gone' },
      // No origin, and an album: in no playlist.
      play(1, 0, 5),
      { ...play(1, 0, 6), fromKind: 'album', fromName: 'Discovery' },
      // Only skipped through: not listened to.
      { ...from(4, 0, 7), listenedMs: 5_000, completed: false },
    ]
    const lists = [1, 2, 3, 4].map((id) => ({ id }))
    const times = recapOf(history, tracks, { year: 2026, month: null }).playlistTimes
    expect(mostPlayed(times, lists).map((ranked) => [ranked.playlist.id, ranked.ms])).toEqual([[2, 60 * 60_000], [1, 30 * 60_000]])
    // One page playing under two ids (Liked Music, yours folded into the account's): their time adds up.
    expect(mostPlayed(times, [{ id: 3 }, { id: 1 }], (id) => (id === 3 ? [2, 3] : [id])).map((ranked) => ranked.playlist.id)).toEqual([3, 1])
  })

  it('ends on the profile card: the time, the top artists, the playlists played the most', () => {
    const recap = recapOf([play(1, 8, 1), play(1, 8, 2), play(2, 8, 3)], tracks, { year: 2026, month: null })
    const profile = recapSlides(recap, [{ name: 'Road trip', ms: 90 * 60_000, track: tracks[1] }]).at(-1)!
    expect(profile.id).toBe('profile')
    expect(profile.title).toBe('1 h 30 min of music')
    expect(profile.rows?.map(rowTitle)).toEqual(['1. Daft Punk', '2. Kavinsky', 'Road trip'])
    expect(profile.rows?.at(-1)?.sub).toBe('1 h 30 min')
    // The playlist's row carries the song whose cover it shows, in the story and on the picture.
    expect(profile.rows?.at(-1)?.track).toBe(tracks[1])
    // Nothing heard: no profile.
    expect(recapSlides(recapOf([], tracks, { year: 2026, month: null })).some((c) => c.id === 'profile')).toBe(false)
  })

  it('ranks five artists and three playlists on the profile card', () => {
    const many = [1, 2, 3, 4, 5, 6].map((id) => t(id, `Song ${id}`, `Artist ${id}`))
    const recap = recapOf(many.map((track) => play(track.id, 8, track.id)), many, { year: 2026, month: null })
    const lists = ['A', 'B', 'C', 'D'].map((name) => ({ name, ms: 60_000 }))
    const rows = recapSlides(recap, lists).at(-1)!.rows!
    expect(rows.map((row) => row.rank ?? row.title)).toEqual([1, 2, 3, 4, 5, 'A', 'B', 'C'])
    // No playlist heard: no playlist row, never a stand-in.
    expect(recapSlides(recap).at(-1)!.rows).toHaveLength(5)
  })

  // Old Band last year, then three artists new in 2026, a month each.
  const more = [...tracks, t(4, 'Teardrop', 'Massive Attack', 'Mezzanine')]
  const history = [play(3, 11, 31, 12, 2025), play(1, 0, 5), play(1, 0, 6), play(2, 1, 6), play(4, 2, 7)]
  const year = { year: 2026, month: null }
  const ids = (plays: Play[], month: number | null = null) => recapSlides(recapOf(plays, more, { year: 2026, month })).map((s) => s.id)

  it('orders the story’s slides, for a year and for a month, the profile last', () => {
    expect(ids(history)).toEqual(['opening', 'time', 'day', 'artist', 'songs', 'album', 'months', 'habits', 'discoveries', 'personality', 'profile'])
    expect(recapSlides(recapOf(history, more, year)).map((s) => s.scene)).toEqual(['opening', 'time', 'day', 'artist', 'songs', 'album', 'months', 'clock', 'discoveries', 'personality', 'share'])
    expect(ids(history, 2)).toEqual(['opening', 'time', 'day', 'artist', 'songs', 'album', 'habits', 'personality', 'profile'])
  })

  it('leaves out a slide without enough to say', () => {
    // Two new artists; then nothing heard before the year; then one month only.
    expect(ids(history.slice(0, -1))).not.toContain('discoveries')
    expect(ids(history.slice(1))).not.toContain('discoveries')
    expect(ids(history.slice(0, 3))).not.toContain('months')
    expect(ids([])).toEqual(['opening', 'time', 'habits', 'personality'])
  })

  it('gives each slide what its picture needs', () => {
    const slide = (id: string, month: number | null = null) => recapSlides(recapOf(history, more, { year: 2026, month })).find((s) => s.id === id)!
    const time = slide('time')
    expect([time.title, time.meter?.values.length, time.meter?.top, time.meter?.labels[0], time.figures?.map((f) => f.value)]).toEqual(['2 h', 12, 0, 'J', ['January', '1 h']])
    const march = slide('time', 2)
    expect([march.meter?.values.length, march.meter?.top, march.figures?.map((f) => f.value)]).toEqual([31, 6, ['1', '30 min']])
    expect(march.meter?.labels.filter(Boolean)).toEqual(['1', '8', '15', '22', '29'])
    const day = slide('day')
    expect([day.title, day.sub, day.meter?.top, day.rows?.[0].value]).toEqual(['Monday, January 5', '30 min of music · 1 listen', 12, '1 listen'])
    expect(slide('months').tiles?.map((tile) => tile.title).slice(0, 4)).toEqual(['One More Time', 'Nightcall', 'Teardrop', undefined])
    const found = slide('discoveries')
    expect([found.title, found.sub]).toEqual(['3 new artists', 'You stayed longest with Daft Punk.'])
    expect(found.rows?.map((r) => [r.title, r.sub, r.value, r.rank])).toEqual([
      ['Kavinsky', 'First heard in February', '30 min', undefined],
      ['Massive Attack', 'First heard in March', '30 min', undefined],
    ])
    // Four new artists in one month: three coins all the same, no month said.
    const five = [...more, t(5, 'Veridis Quo', 'Justice')]
    const april = recapSlides(recapOf([play(3, 0, 1), play(1, 3, 1), play(2, 3, 2), play(4, 3, 3), play(5, 3, 4)], five, { year: 2026, month: 3 })).find((s) => s.id === 'discoveries')!
    expect([april.title, april.rows?.map((r) => [r.title, r.sub])]).toEqual([
      '4 new artists',
      [
        ['Kavinsky', undefined],
        ['Massive Attack', undefined],
      ],
    ])
    expect(slide('habits').figures?.map((f) => f.label)).toEqual(['Your day of the week', 'Days in a row'])
  })

  it('writes the hour as the system’s English region does, in an English interface only', () => {
    const at17 = (system: string) => hourName(17, system).replace(/\s/g, ' ')
    expect(['en-GB', 'en-US', 'fr-FR', ''].map(at17)).toEqual(['17:00', '5 PM', '5 PM', '5 PM'])
    useLang.setState({ lang: 'fr' })
    expect(at17('en-US')).toBe('17 h')
    // A language whose hour alone is bare digits gets its minutes; one with a word for it keeps it.
    const in17 = (['es', 'ru', 'de', 'ja'] as const).map((language) => {
      useLang.setState({ lang: language })
      return at17('en-US')
    })
    expect(in17).toEqual(['17:00', '17:00', '17 Uhr', '17時'])
    useLang.setState({ lang: 'en' })
  })
})
