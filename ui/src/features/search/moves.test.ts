import { describe, expect, it, vi } from 'vitest'
import { nextBox, pressedOnce } from './moves'

it('a held Enter is no second press', () => {
  const press = (key: string, repeat: boolean) => {
    const preventDefault = vi.fn()
    pressedOnce({ key, repeat, preventDefault })
    return preventDefault.mock.calls.length
  }
  expect([press('Enter', true), press('Enter', false), press(' ', true)]).toEqual([1, 0, 0])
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
