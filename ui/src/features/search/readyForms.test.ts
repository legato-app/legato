import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'

const made = vi.hoisted(() => vi.fn())
vi.mock('./match', () => ({ formOf: made }))
vi.mock('../library/filter', () => ({ groupArtists: () => [], groupAlbums: () => [] }))

const songs = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i })) as LibraryTrack[]
const madeIds = () => made.mock.calls.map(([t]) => (t as LibraryTrack).id)

describe('search forms made while idle', () => {
  const field = { matches: (selector: string) => selector === '[data-search]' }
  let page: { focus: (target: unknown) => void; listening: () => boolean }
  let turns: ((idle: { timeRemaining: () => number }) => void)[]
  let startReadyForms: typeof import('./readyForms').startReadyForms
  beforeEach(async () => {
    turns = []
    made.mockClear()
    vi.resetModules()
    vi.stubGlobal('window', { requestIdleCallback: (f: (typeof turns)[number]) => turns.push(f), cancelIdleCallback: () => (turns = []) })
    let heard: ((e: { target: unknown }) => void) | undefined
    page = { focus: (target) => heard?.({ target }), listening: () => !!heard }
    vi.stubGlobal('document', { activeElement: null, addEventListener: (_: string, f: typeof heard) => (heard = f), removeEventListener: () => (heard = undefined) })
    ;({ startReadyForms } = await import('./readyForms'))
  })
  afterEach(() => vi.unstubAllGlobals())
  /** One idle turn, long enough for `more` steps after its first. */
  const turn = (more: number) => turns.shift()!({ timeRemaining: () => (more-- > 0 ? 10 : 0) })

  it('a bit at a time, then the songs that came in, and nothing once stopped', () => {
    let library = songs(0, 120)
    let changed = () => {}
    const stop = startReadyForms(() => library, (f) => ((changed = f), () => (changed = () => {})))
    page.focus(field)
    expect(made).not.toHaveBeenCalled()
    turn(0)
    expect(made).toHaveBeenCalledTimes(50)
    turn(9)
    expect(madeIds()).toEqual(library.map((t) => t.id))
    expect(turns).toHaveLength(0)
    // Something else in the store changed: nothing to do.
    changed()
    expect(turns).toHaveLength(0)
    library = songs(500, 60)
    changed()
    turn(0)
    expect(madeIds().slice(120)).toEqual(library.slice(0, 50).map((t) => t.id))
    stop()
    expect(turns).toHaveLength(0)
  })

  it('nothing before the search field is used', () => {
    const stop = startReadyForms(() => songs(0, 60), () => () => {})
    page.focus({ matches: () => false })
    expect(turns).toHaveLength(0)
    page.focus(field)
    expect([turns.length, page.listening()]).toEqual([1, false])
    stop()
    startReadyForms(() => songs(0, 60), () => () => {})()
    expect(page.listening()).toBe(false)
  })
})
