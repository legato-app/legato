import { afterEach, describe, expect, it, vi } from 'vitest'
import { recapOf, recapSpans } from '../../ui/src/features/stats/recap'
import { recapSlides } from '../../ui/src/features/stats/recapCards'
import type { HomeItem, LibraryTrack, Play, Shelf, YtmListPage, YtmMoodGroup } from '../../ui/src/shared/api'

const ALL = ['opening', 'time', 'day', 'artist', 'songs', 'album', 'months', 'habits', 'discoveries', 'personality', 'profile']

/** The slides of the recap the demo's Stats offers, the page opened on `today`. */
async function slidesOn(today: Date) {
  vi.useFakeTimers({ now: today, toFake: ['Date'] })
  // The demo reads the page's address and keeps nothing in the browser.
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
  vi.resetModules()
  const { answer } = await import('./data')
  const history = answer('play_history', {}) as Play[]
  const { tracks } = answer('library', {}) as { tracks: LibraryTrack[] }
  // Oldest first, as the app hands it out.
  expect(history.every((play, at) => at === 0 || play.startedAt >= history[at - 1].startedAt)).toBe(true)
  const span = recapSpans(history, tracks)[0]
  expect(span).toEqual({ year: today.getFullYear(), month: null })
  return recapSlides(recapOf(history, tracks, span), [{ name: 'Sunday Morning', ms: 90 * 60_000 }]).map((slide) => slide.id)
}

describe('the demo’s listening', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('makes a recap with every slide, whatever the day the page is opened', async () => {
    for (const today of [new Date(2026, 1, 3, 0, 30), new Date(2026, 5, 15, 12), new Date(2026, 11, 31, 23, 30)]) expect(await slidesOn(today)).toEqual(ALL)
  })

  // In January a year has one month: nothing to set out on the wall yet.
  it('leaves only the months out in January', async () => {
    expect(await slidesOn(new Date(2027, 0, 20, 12))).toEqual(ALL.filter((id) => id !== 'months'))
  })
})

it('has something in Explore, and behind each of its cards, moods and Show all', async () => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
  const { answer } = await import('./data')
  const shelvesOf = (cmd: string, args = {}) => (answer(cmd, args) as { shelves: Shelf[] }).shelves
  const shelves = [...shelvesOf('ytm_explore'), ...shelvesOf('ytm_charts', { country: 'FR' })]
  const moods = (answer('ytm_moods', {}) as YtmMoodGroup[]).flatMap((group) => group.moods)
  expect([shelves.length > 1, moods.length > 0]).toEqual([true, true])
  const behind = [...shelves.flatMap(({ more }) => more ?? []), ...moods.map(({ params }) => ({ id: 'FEmusic_moods_and_genres_category', params }))].flatMap((more) => shelvesOf('ytm_more', { more }))
  const items: HomeItem[] = [...shelves, ...behind].flatMap((shelf) => shelf.items)
  for (const { title, track, list } of items) {
    if (!track) expect(answer('ytm_page', { list }) as YtmListPage, title).toMatchObject({ title, tracks: expect.arrayContaining([expect.anything()]) })
  }
  vi.unstubAllGlobals()
})
