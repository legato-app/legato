import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextBox, offerFocus } from './moves'

describe('the top result that takes the focus', () => {
  /** A button and its listeners; `press` says whether the key gets through. */
  const button = () => {
    const heard: Record<string, (e: unknown) => void> = {}
    const dataset: Record<string, string> = {}
    const element = { dataset, focus: vi.fn(), addEventListener: (type: string, listener: (e: unknown) => void) => (heard[type] = listener), removeEventListener: (type: string) => delete heard[type] }
    const press = (key: string, repeat = false) => {
      const preventDefault = vi.fn()
      heard.keydown?.({ key, repeat, preventDefault })
      return !preventDefault.mock.calls.length
    }
    return { element: element as unknown as HTMLElement, dataset, press, leave: () => heard.blur({}) }
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('plays on a second Enter, not on one still held', () => {
    const { element, press } = button()
    offerFocus(element, 40)
    expect([press('Enter', true), press('Enter'), press(' ', true)]).toEqual([false, true, true])
  })
  it('come late, plays on an Enter pressed once it was seen', () => {
    const { element, press } = button()
    offerFocus(element, 1200)
    vi.advanceTimersByTime(100)
    const surprised = press('Enter')
    vi.advanceTimersByTime(200)
    expect([surprised, press('Enter')]).toEqual([false, true])
  })
  it('leaves Space to the player until the focus goes', () => {
    const { element, dataset, leave } = button()
    offerFocus(element, 40)
    expect('spacePauses' in dataset).toBe(true)
    leave()
    expect('spacePauses' in dataset).toBe(false)
  })
})

describe('an arrow between results', () => {
  const box = (left: number, top: number, width = 100, height = 50) => ({ left, top, right: left + width, bottom: top + height })
  // The top result at the left, two columns of songs beside it, three cards under them.
  const top = box(0, 0, 100, 160)
  const songs = [box(120, 0), box(120, 50), box(120, 100), box(240, 0), box(240, 50)]
  const cards = [box(0, 200), box(120, 200), box(240, 200)]
  const reach = (from: typeof top, arrow: Parameters<typeof nextBox>[2]) => {
    const others = [top, ...songs, ...cards].filter((other) => other !== from)
    return others[nextBox(from, others, arrow)]
  }

  it('follows the column, then goes to the next block', () => {
    expect(reach(songs[0], 'ArrowDown')).toBe(songs[1])
    expect(reach(songs[2], 'ArrowDown')).toBe(cards[1])
    expect(reach(top, 'ArrowDown')).toBe(cards[0])
    expect(reach(cards[1], 'ArrowUp')).toBe(songs[2])
  })

  it('skips no line, however far aside', () => {
    expect(reach(songs[4], 'ArrowDown')).toBe(songs[2])
    const [fourth, onlyOne, under] = [box(360, 0), box(0, 100), box(360, 200)]
    expect(nextBox(fourth, [onlyOne, under], 'ArrowDown')).toBe(0)
  })

  it('goes sideways by the places on screen, whichever way the page reads', () => {
    expect(reach(top, 'ArrowRight')).toBe(songs[0])
    expect(reach(songs[1], 'ArrowRight')).toBe(songs[4])
    expect(reach(songs[4], 'ArrowLeft')).toBe(songs[1])
    expect(reach(cards[0], 'ArrowRight')).toBe(cards[1])
    expect(nextBox(cards[1], [...songs, cards[0]], 'ArrowRight')).toBe(-1)
  })

  it('has nowhere to go past the edge', () => {
    expect(nextBox(top, [...songs, ...cards], 'ArrowUp')).toBe(-1)
    expect(nextBox(cards[2], [top, ...songs, cards[0]], 'ArrowRight')).toBe(-1)
    expect(nextBox(top, [], 'ArrowDown')).toBe(-1)
  })
})
