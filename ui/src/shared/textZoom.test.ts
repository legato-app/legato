import { expect, it } from 'vitest'
import { TEXT_SCALES } from './theme/theme'
import { textZoom } from './textZoom'

it('leaves heights alone at every text size the app offers, and grows them with a larger text from outside', () => {
  for (const scale of Object.values(TEXT_SCALES)) expect(textZoom(16 * scale, scale)).toBeCloseTo(1, 10)
  // Twice the browser's 16 px, over the app's usual size.
  expect(textZoom(32, TEXT_SCALES.normal)).toBeCloseTo(32 / 17.28, 10)
  // Smaller, or not known yet: never shrunk.
  expect(textZoom(12, 1)).toBe(1)
  expect(textZoom(0, 1)).toBe(1)
})
