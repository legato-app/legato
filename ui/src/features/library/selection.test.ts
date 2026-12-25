import { describe, expect, it } from 'vitest'
import { all, follow, NONE, pick, picked, pickedRows, rowsTakeKey, step } from './selection'

const list = [{ id: 10 }, { id: 11 }, { id: 12 }, { id: 13 }, { id: 14 }]
const ids = (s: { ids: Set<number> }) => [...s.ids].sort()

describe('selection', () => {
  it('click, Ctrl+click and Shift+click like a file list', () => {
    let s = pick(NONE, list, 1, 'only')
    expect(ids(s)).toEqual([11])
    s = pick(s, list, 3, 'toggle')
    expect(ids(s)).toEqual([11, 13])
    s = pick(s, list, 1, 'toggle')
    expect(ids(s)).toEqual([13])
    // Shift: from the anchor (last Ctrl+click) to here.
    s = pick(s, list, 0, 'range')
    expect(ids(s)).toEqual([10, 11])
    expect(s.anchor).toBe(1)
    s = pick(s, list, 3, 'range')
    expect(ids(s)).toEqual([11, 12, 13])
    // Unknown row: nothing changes.
    expect(pick(s, list, 9, 'only')).toBe(s)
  })

  it('arrows move, Shift+arrows extend, ends are kept', () => {
    let s = step(NONE, list, 0, false)
    expect(ids(s)).toEqual([10])
    s = step(s, list, 1, true)
    s = step(s, list, 2, true)
    expect(ids(s)).toEqual([10, 11, 12])
    s = step(s, list, 99, false)
    expect(ids(s)).toEqual([14])
    expect(s.cursor).toBe(4)
    expect(step(NONE, [], 3, false)).toBe(NONE)
  })

  it('follows its songs through a refresh of the list', () => {
    const three = step(step(pick(NONE, list, 1, 'only'), list, 2, true), list, 3, true)
    // A song added above, 12 gone, 13 before 11: what is left stays picked, anchor and cursor on their songs.
    const after = [{ id: 9 }, { id: 10 }, { id: 13 }, { id: 11 }, { id: 14 }]
    const kept = follow(three, list, after)
    expect(ids(kept)).toEqual([11, 13])
    expect([kept.anchor, kept.cursor]).toEqual([3, 2])
    // The cursor's song gone: no cursor. Every song gone: nothing.
    expect(follow(pick(NONE, list, 2, 'only'), list, after)).toEqual(NONE)
    // A song in the list twice: the cursor stays on its own row.
    const twice = [{ id: 10 }, { id: 11 }, { id: 10 }]
    expect(follow(pick(NONE, twice, 2, 'only'), twice, twice.map((t) => ({ ...t }))).cursor).toBe(2)
  })

  it('all, and picked rows in list order', () => {
    const s = all(list)
    expect(ids(s)).toEqual([10, 11, 12, 13, 14])
    const some = pick(pick(NONE, list, 3, 'toggle'), list, 0, 'toggle')
    expect(picked(some, list).map((t) => t.id)).toEqual([10, 13])
    expect([picked(some, [...list, ...list]).length, picked(some, [...list, ...list], true).map((t) => t.id)]).toEqual([4, [10, 13]])
    expect(pickedRows(some, list)).toEqual([[0, 10], [3, 13]])
  })
})

it('leaves a key to the button that has it: Enter on a card under the songs opens it, no song plays', () => {
  const inside = (row: boolean) => ({ closest: () => (row ? {} : null) }) as unknown as Element
  const [list, rowButton, card] = [inside(false), inside(true), inside(false)]
  expect(['Enter', 'ArrowDown'].map((key) => rowsTakeKey(key, list, list))).toEqual([true, true])
  expect(['Enter', 'ArrowDown'].map((key) => rowsTakeKey(key, rowButton, list))).toEqual([false, true])
  expect(['Enter', 'ArrowDown'].map((key) => rowsTakeKey(key, card, list))).toEqual([false, false])
})
