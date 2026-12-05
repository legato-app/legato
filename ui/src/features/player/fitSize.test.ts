import { expect, it } from 'vitest'
import { fitSize, floorFor } from './fitSize'

it('keeps the full size when it fits, shrinks only as much as needed, stops at the floor', () => {
  expect(fitSize(88, 28, () => true)).toBe(88)
  for (const widest of [87, 61, 29, 28]) expect(fitSize(88, 28, (size) => size <= widest)).toBe(widest)
  expect(fitSize(87.5, 28, (size) => size <= 60)).toBe(60)
  expect(fitSize(88, 28, () => false)).toBe(28)
  // Already under the floor (a tiny window): left as it is.
  expect(fitSize(20, 28, () => false)).toBe(20)
})

it('lowers the floor only when the room cannot hold two lines at it', () => {
  expect(floorFor(28, Infinity)).toBe(28)
  expect(floorFor(28, 60)).toBe(28)
  expect(floorFor(28, 47)).toBe(22)
  expect(floorFor(18, -20)).toBe(18)
})
