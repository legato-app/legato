import { describe, expect, it } from 'vitest'
import type { Play } from '../../shared/api'
import { recapSpans } from './recap'
import { periodEntries, recapOffer } from './recapOffer'
import { spanLabel } from './recapCards'

const play = (minutes: number, year: number, month: number, day = 1): Play => ({ trackId: 1, startedAt: Math.floor(new Date(year, month, day, 12).getTime() / 1000), listenedMs: minutes * 60_000, completed: true })
const now = new Date(2026, 9, 20)

describe('recap banner', () => {
  it('shows nothing before any listening', () => {
    expect(recapOffer([], now)).toEqual({ state: 'none' })
    expect(recapOffer([play(0, 2026, 9)], now)).toEqual({ state: 'none' })
  })

  it('counts this month’s minutes toward the hour, a LED for each five', () => {
    // Last month's don't count.
    expect(recapOffer([play(30, 2026, 8), play(12, 2026, 9), play(10.5, 2026, 9, 2)], now)).toEqual({ state: 'soon', minutes: 22, lit: 4 })
    expect(recapOffer([play(59.9, 2026, 9)], now)).toEqual({ state: 'soon', minutes: 59, lit: 11 })
    expect(recapOffer([play(40, 2025, 9)], now)).toEqual({ state: 'soon', minutes: 0, lit: 0 })
  })

  it('is ready with an hour, its menu in the order of the spans', () => {
    const history = [play(70, 2025, 11), play(70, 2026, 8), play(70, 2026, 9)]
    const offer = recapOffer(history, now)
    expect(offer).toEqual({ state: 'ready', spans: recapSpans(history) })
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
