import { describe, expect, it } from 'vitest'
import { answered, latestOnly, type Loaded, wantsOlder, withNewest } from './loading'

const play = (startedAt: number) => ({ trackId: 1, startedAt, listenedMs: 1000, completed: true })
const times = (plays: { startedAt: number }[]) => plays.map((p) => p.startedAt)

describe('history loading', () => {
  it('drops an answer once a later request was made', () => {
    const ask = latestOnly()
    const paging = ask()
    expect(paging()).toBe(true)
    const reset = ask()
    expect([paging(), reset()]).toEqual([false, true])
  })
  it('puts the newest page over the older ones already loaded', () => {
    expect(times(withNewest([play(30), play(20), play(10)], [play(40), play(30)], 2))).toEqual([40, 30, 20, 10])
    // Not a full page: that is all there is, so a reset empties the list.
    expect(withNewest([play(30), play(20)], [], 2)).toEqual([])
    expect(times(withNewest([play(30)], [play(40)], 2))).toEqual([40])
  })

  const first = (page: ReturnType<typeof play>[] | null) => answered({ plays: null, more: true, failed: null }, 'newest', page, 2)
  it('goes on after a refresh that failed: what was shown stays, older plays still come', () => {
    const failed = answered(first([play(40), play(30)]), 'newest', null, 2)
    expect([times(failed.plays!), failed.failed, wantsOlder(failed)]).toEqual([[40, 30], 'newest', true])
    const older = answered(failed, 'older', [play(20)], 2)
    expect([times(older.plays!), older.failed, wantsOlder(older)]).toEqual([[40, 30, 20], null, false])
  })
  it('an older page that failed isn’t asked for without end, only after the next refresh', () => {
    const failed = answered(first([play(40), play(30)]), 'older', null, 2)
    expect([times(failed.plays!), wantsOlder(failed)]).toEqual([[40, 30], false])
    expect(wantsOlder(answered(failed, 'newest', [play(50), play(40)], 2))).toBe(true)
  })
  it('has nothing to show when the first read failed, and all of it after another try', () => {
    const failed: Loaded = first(null)
    expect([failed.plays, failed.failed, wantsOlder(failed)]).toEqual([null, 'newest', false])
    expect(answered(failed, 'newest', [play(40)], 2)).toEqual({ plays: [play(40)], more: false, failed: null })
  })
})
