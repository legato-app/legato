import { expect, it } from 'vitest'
import { comingOwn, redrawsOnShuffle, withoutUnplayedDraws } from './redrawPlan'

it('draws again the songs of a queue with no list of its own, and keeps those of a list', () => {
  for (const kind of ['radio', 'mix', 'walk', 'dj', undefined] as const) expect(redrawsOnShuffle(kind), String(kind)).toBe(true)
  for (const kind of ['playlist', 'album', 'artist', 'songs'] as const) expect(redrawsOnShuffle(kind), kind).toBe(false)
})

it('takes the songs still to come that the app chose: not the played, not the current, not the user’s', () => {
  // order 0 1 [2] 3 4 5: song 2 plays, 0 and 1 were played, the user queued 3.
  expect(comingOwn([0, 1, 2, 3, 4, 5], 2, [3])).toEqual([4, 5])
  expect(comingOwn([0, 1, 2, 3, 4, 5], 2, [])).toEqual([3, 4, 5])
  expect(comingOwn([0, 1, 2], 2, [])).toEqual([])
  expect(comingOwn([0, 1, 2], 9, [])).toEqual([])
  expect(comingOwn([0, 1, 2, 3, 4, 5], 0, [], 2)).toEqual([1, 2])
})

it('takes out the drawn songs that have not played when Shuffle goes off, and nothing that was played', () => {
  // Before the toggle: played 0, 1, 7 (a drawn one), playing 2; to come 8, 9 (drawn).
  const before = { order: [0, 1, 7, 2, 8, 9, 3], index: 2 }
  const plain = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  expect(withoutUnplayedDraws(plain, before, new Set([7, 8, 9]))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  expect(withoutUnplayedDraws(plain, before, new Set())).toEqual(plain)
})
