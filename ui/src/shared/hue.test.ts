import { expect, it } from 'vitest'
import { hueOf } from './hue'

it('a name keeps its hue; one with no letter has one all the same', () => {
  expect(hueOf('Road trip')).toBe(hueOf('Road trip'))
  expect(hueOf('Road trip')).toBeLessThan(360)
  expect(hueOf('')).toBe(0)
})
