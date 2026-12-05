import { describe, expect, it } from 'vitest'
import type { LibraryTrack, Play } from '../../shared/api'
import { periodStart, statsOf, weekdayName } from './stats'

const t = (id: number, title: string, artist: string, album: string | null = null): LibraryTrack => ({ id, added: id, addedAt: null, title, artist, album, durationMs: 200_000, isrc: null, ids: { youtube: `y${id}` } })
const tracks = [t(1, 'One More Time', 'Daft Punk', 'Discovery'), t(2, 'Aerodynamic', 'Daft Punk', 'Discovery'), t(3, 'Nightcall', 'Kavinsky', 'OutRun'), t(4, 'Old', 'Old Band')]
const now = new Date(2026, 9, 23, 18, 0)
// Local time, `daysAgo` days before `now`.
const at = (daysAgo: number, hour = 12) => Math.floor(new Date(2026, 9, 23 - daysAgo, hour).getTime() / 1000)
const play = (trackId: number, daysAgo: number, listenedMs = 200_000, hour = 12): Play => ({ trackId, startedAt: at(daysAgo, hour), listenedMs, completed: listenedMs >= 200_000 })

describe('stats', () => {
  it('names weekdays from Monday, in the language asked', () => {
    expect([0, 5, 6].map((day) => weekdayName(day, 'en-US', 'long'))).toEqual(['Monday', 'Saturday', 'Sunday'])
    expect(weekdayName(0, 'fr', 'short')).toBe('lun.')
  })

  it('starts periods at local midnight', () => {
    expect(new Date(periodStart('4w', now))).toEqual(new Date(2026, 8, 26))
    expect(new Date(periodStart('year', now))).toEqual(new Date(2026, 0, 1))
    expect(periodStart('all', now)).toBe(0)
  })

  it('ranks songs, artists and albums of the period', () => {
    const history = [play(4, 60), play(1, 3), play(1, 2, 200_000, 8), play(3, 2), play(2, 1, 10_000), play(1, 0, 200_000, 8)]
    const s = statsOf(history, tracks, '4w', now)
    expect(s.listens).toBe(4)
    expect(s.ms).toBe(810_000)
    // Song 2, only skipped, ranks nowhere.
    expect(s.topSongs.map((r) => [r.item.id, r.listens])).toEqual([
      [1, 3],
      [3, 1],
    ])
    expect(s.topArtists.map((r) => r.item.name)).toEqual(['Daft Punk', 'Kavinsky'])
    expect(s.topAlbums[0].item.album).toBe('Discovery')
    expect(s.byHour[8]).toBe(400_000)
    expect(s.newArtists).toBe(2)
    expect(s.timeline.ms.reduce((a, b) => a + b, 0)).toBe(810_000)
    expect(s.timeline.starts).toHaveLength(28)
  })

  it('leaves audiobooks out, their time too', () => {
    const book = { ...t(5, 'Book', 'Author'), audiobook: true, musicness: 'notMusic' as const }
    // Listed with the books for its length only (a DJ set): music all the same.
    const long = { ...t(6, 'Set', 'DJ'), audiobook: true, musicness: 'music' as const }
    const s = statsOf([play(5, 1, 3_600_000), play(6, 1), play(1, 0)], [...tracks, book, long], '4w', now)
    expect([s.listens, s.ms]).toEqual([2, 400_000])
    expect(s.topArtists.map((r) => r.item.name).sort()).toEqual(['DJ', 'Daft Punk'])
  })

  it('counts only listens as songs, artists and days in a row, time keeping every second', () => {
    const skips = [play(1, 1, 12_000), play(3, 1, 12_000)]
    const none = statsOf(skips, tracks, '4w', now)
    expect([none.ms, none.listens, none.songs, none.artists, none.streak, none.bestStreak]).toEqual([24_000, 0, 0, 0, 0, 0])
    expect([none.topSongs, none.topArtists, none.topAlbums]).toEqual([[], [], []])
    // Skips alone: heard time, but no day with music.
    expect([none.daysWithMusic, none.biggestDayStart]).toEqual([0, null])
    const one = statsOf([...skips, play(2, 0, 31_000)], tracks, '4w', now)
    expect([one.ms, one.listens, one.songs, one.artists, one.streak, one.bestStreak]).toEqual([55_000, 1, 1, 1, 1, 1])
    // Its artist keeps the time of the song skipped too.
    expect(one.topArtists.map((r) => [r.item.name, r.ms])).toEqual([['Daft Punk', 43_000]])
  })

  it('counts streaks of days in a row', () => {
    const s = statsOf([play(1, 9), play(1, 8), play(1, 7), play(1, 2), play(1, 1), play(1, 0)], tracks, 'all', now)
    expect(s.bestStreak).toBe(3)
    expect(s.streak).toBe(3)
    expect(statsOf([play(1, 2), play(1, 1)], tracks, 'all', now).streak).toBe(2)
  })

  it('counts the days with music, finds the biggest, and ranks the artists first heard', () => {
    // Old Band was heard before the period; day 1 holds only a skip.
    const history = [play(4, 60), play(1, 3), play(3, 2), play(3, 2, 200_000, 13), play(3, 2, 200_000, 14), play(4, 1, 10_000), play(1, 0)]
    const s = statsOf(history, tracks, '4w', now)
    expect(s.daysWithMusic).toBe(3)
    expect(new Date(s.biggestDayStart!)).toEqual(new Date(2026, 9, 21))
    expect(s.newArtistsRanked.map((a) => [a.item.name, a.item.cover.id, a.ms, a.firstPlay])).toEqual([
      ['Kavinsky', 3, 600_000, at(2) * 1000],
      ['Daft Punk', 1, 400_000, at(3) * 1000],
    ])
    expect(s.newArtists).toBe(2)
    // An artist only skipped isn't new; one skipped, then heard, is first heard when listened.
    const skipped = statsOf([play(3, 3, 0), play(1, 2, 0), play(1, 1)], tracks, '4w', now)
    expect([skipped.newArtists, skipped.newArtistsRanked.map((a) => [a.item.name, a.firstPlay])]).toEqual([1, [['Daft Punk', at(1) * 1000]]])
    // Nor is one only skipped among the artists heard.
    expect(skipped.artists).toBe(1)
    // The same before the period: a skip back then leaves the artist new now, and nothing was heard before.
    const skippedBefore = statsOf([play(4, 60, 0), play(4, 1)], tracks, '4w', now)
    expect([skippedBefore.newArtists, skippedBefore.heardBefore]).toEqual([1, false])
    expect([s.heardBefore, statsOf(history.slice(1), tracks, '4w', now).heardBefore]).toEqual([true, false])
    const none = statsOf([], tracks, 'all', now)
    expect([none.daysWithMusic, none.biggestDayStart, none.newArtistsRanked]).toEqual([0, null, []])
  })
})
