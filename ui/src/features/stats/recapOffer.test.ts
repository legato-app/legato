import { describe, expect, it } from 'vitest'
import type { LibraryTrack, Play } from '../../shared/api'
import { recapSpans } from './recap'
import { periodEntries, recapDue, recapOffer, seeRecap, spanKey } from './recapOffer'
import { spanLabel } from './recapCards'

const play = (minutes: number, year: number, month: number, day = 1): Play => ({ trackId: 1, startedAt: Math.floor(new Date(year, month, day, 12).getTime() / 1000), listenedMs: minutes * 60_000, completed: true })
const now = new Date(2026, 9, 20)
// The plays above are of a song the library no longer has: it counts as music.
const book = { id: 2, audiobook: true, musicness: 'notMusic' } as LibraryTrack
const offerOf = (history: Play[]) => recapOffer(history, [book], now)
const chapter = (minutes: number, month: number): Play => ({ ...play(minutes, 2026, month), trackId: book.id })

describe('recap card on Home', () => {
  const due = (month: number, day: number, seen: string[] = []) => recapDue(new Date(2027, month, day, 12), seen).map(spanKey)

  it('offers the month just ended for a week, the year all January', () => {
    expect(due(2, 15)).toEqual([])
    expect(due(2, 3)).toEqual(['2027-2'])
    expect(due(2, 8)).toEqual([])
    expect(due(0, 3)).toEqual(['2026', '2026-12'])
    expect(due(0, 20)).toEqual(['2026'])
  })

  it('never offers what was seen, and remembers four', () => {
    expect(due(0, 3, ['2026'])).toEqual(['2026-12'])
    expect(due(0, 9, ['2026'])).toEqual([])
    expect(due(2, 3, ['2027-2'])).toEqual([])
    expect(seeRecap(['2026', '2026-12', '2027-1', '2027-2'], { year: 2027, month: 2 })).toEqual(['2026-12', '2027-1', '2027-2', '2027-3'])
    expect(seeRecap(['2026', '2027-1'], { year: 2026, month: null })).toEqual(['2027-1', '2026'])
  })
})

describe('recap banner', () => {
  it('shows nothing before any listening', () => {
    expect(offerOf([])).toEqual({ state: 'none' })
    expect(offerOf([play(0, 2026, 9)])).toEqual({ state: 'none' })
  })

  it('counts no audiobook toward the hour', () => {
    expect(offerOf([chapter(200, 9)])).toEqual({ state: 'none' })
    expect(offerOf([chapter(200, 9), play(12, 2026, 9)])).toEqual({ state: 'soon', minutes: 12, lit: 2 })
  })

  it('counts this month’s minutes toward the hour, a LED for each five', () => {
    // Last month's don't count.
    expect(offerOf([play(30, 2026, 8), play(12, 2026, 9), play(10.5, 2026, 9, 2)])).toEqual({ state: 'soon', minutes: 22, lit: 4 })
    expect(offerOf([play(59.9, 2026, 9)])).toEqual({ state: 'soon', minutes: 59, lit: 11 })
    expect(offerOf([play(40, 2025, 9)])).toEqual({ state: 'soon', minutes: 0, lit: 0 })
  })

  it('is ready with an hour, its menu in the order of the spans', () => {
    const history = [play(70, 2025, 11), play(70, 2026, 8), play(70, 2026, 9)]
    const offer = offerOf(history)
    expect(offer).toEqual({ state: 'ready', spans: recapSpans(history, [book]) })
    if (offer.state !== 'ready') return
    const picks: unknown[] = []
    const entries = periodEntries(offer.spans, offer.spans[1], (span) => picks.push(span)).filter(Boolean)
    const items = entries.flatMap((entry) => (typeof entry === 'object' && entry ? [entry] : []))
    expect(items.map((item) => item.label)).toEqual(offer.spans.map(spanLabel))
    expect(items.map((item) => item.checked)).toEqual([false, true, false, false, false])
    // One line, between the two years.
    expect(entries.indexOf('-')).toBe(3)
    items[0].onSelect?.()
    expect(picks).toEqual([offer.spans[0]])
  })
})
