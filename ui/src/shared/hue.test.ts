import { expect, it } from 'vitest'
import { hueOf, initialOf } from './hue'

it('a name keeps its hue and its initial; one with no letter has a mark all the same', () => {
  expect(hueOf('Road trip')).toBe(hueOf('Road trip'))
  expect(hueOf('Road trip')).toBeLessThan(360)
  expect(hueOf('')).toBe(0)
  expect([initialOf('  été 2024'), initialOf('日本'), initialOf('★★'), initialOf('')]).toEqual(['É', '日', '?', '?'])
})
