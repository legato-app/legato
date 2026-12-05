import { describe, expect, it } from 'vitest'
import { recapClock, recapKey, slideClick, SLIDE_MS, startClock, type RecapClock, type RecapClockAction } from './recapClock'

const after = (...actions: RecapClockAction[]) => actions.reduce(recapClock, startClock(3))
const where = ({ at, elapsed }: RecapClock) => [at, elapsed]
const tick = (ms: number): RecapClockAction => ({ type: 'tick', ms })

describe('recap clock', () => {
  it('moves on when a slide’s time is up, and stays on the last one', () => {
    expect(where(after(tick(100)))).toEqual([0, 100])
    expect(where(after(tick(SLIDE_MS)))).toEqual([1, 0])
    const ended = after(tick(SLIDE_MS), tick(SLIDE_MS), tick(SLIDE_MS))
    expect(where(ended)).toEqual([2, SLIDE_MS])
    expect(recapClock(ended, tick(100))).toBe(ended)
  })

  it('goes next and back from the start of a slide, never past an end', () => {
    expect(where(after(tick(100), { type: 'next' }))).toEqual([1, 0])
    expect(where(after({ type: 'next' }, { type: 'back' }))).toEqual([0, 0])
    expect(where(after({ type: 'back' }))).toEqual([0, 0])
    expect(where(after({ type: 'next' }, { type: 'next' }, { type: 'next' }))).toEqual([2, 0])
  })

  it('jumps to a slide and plays again from there', () => {
    expect(after({ type: 'pause' }, { type: 'go', at: 2 })).toMatchObject({ at: 2, elapsed: 0, paused: false })
    expect(where(after({ type: 'go', at: 5 }))).toEqual([0, 0])
  })

  it('waits while paused or held; letting go keeps a pause', () => {
    expect(where(after({ type: 'pause' }, tick(100)))).toEqual([0, 0])
    expect(where(after({ type: 'pause' }, { type: 'pause' }, tick(100)))).toEqual([0, 100])
    expect(where(after({ type: 'hold', held: true }, tick(100)))).toEqual([0, 0])
    expect(where(after({ type: 'pause' }, { type: 'hold', held: true }, { type: 'hold', held: false }, tick(100)))).toEqual([0, 0])
  })
})

describe('a click on a slide', () => {
  const click = (more: object = {}, end = false) => slideClick({ button: 0, defaultPrevented: false, target: { closest: () => null } as unknown as Element, ...more }, end)

  it('pauses with the left button, not on a button or the end slide', () => {
    expect(click()).toBe('pause')
    const button = { closest: (selector: string) => (selector === 'button' ? {} : null) } as unknown as Element
    expect([click({ button: 2 }), click({ target: button }), click({ defaultPrevented: true }), click({}, true)]).toEqual([null, null, null, null])
  })
})

describe('recap keys', () => {
  /** A target inside `tag`, as `closest` sees it; `focusVisible` = reached by keyboard. */
  const inside = (tag: string, focusVisible = false) => ({ closest: (selector: string) => (selector.split(', ').includes(tag) ? { matches: () => focusVisible } : null) }) as unknown as Element
  const press = (key: string, more: object = {}) => recapKey({ key, repeat: false, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, target: inside('div'), ...more })

  it('moves, pauses and closes', () => {
    expect(['ArrowLeft', 'ArrowRight', ' ', 'Escape', 'a'].map((key) => press(key))).toEqual(['back', 'next', 'pause', 'close', null])
  })

  it('leaves text fields, shortcuts and handled keys alone', () => {
    for (const tag of ['input', 'select', 'textarea']) expect([' ', 'ArrowLeft', 'Escape'].map((key) => press(key, { target: inside(tag) }))).toEqual([null, null, null])
    expect([press('ArrowRight', { ctrlKey: true }), press('ArrowRight', { altKey: true }), press(' ', { defaultPrevented: true }), press(' ', { repeat: true })]).toEqual([null, null, null, null])
  })

  it('leaves a radio group its arrows and a menu every key', () => {
    expect(['ArrowLeft', 'ArrowRight', 'Escape'].map((key) => press(key, { target: inside('[role=radiogroup]') }))).toEqual([null, null, 'close'])
    expect(['ArrowLeft', 'ArrowRight', ' ', 'Escape'].map((key) => press(key, { target: inside('[role=menu]') }))).toEqual([null, null, null, null])
  })

  it('leaves Space to a button reached by keyboard only', () => {
    expect([press(' ', { target: inside('button', true) }), press(' ', { target: inside('button') })]).toEqual([null, 'pause'])
  })
})
