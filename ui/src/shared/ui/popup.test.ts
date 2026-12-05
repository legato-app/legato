import { expect, it } from 'vitest'
import { popupLeft } from './popup'

it('lines a popup up with its button’s start or end, as the text is written, inside the window', () => {
  const button = { left: 400, right: 500 }
  expect(popupLeft(button, 200, false, 1000)).toBe(400)
  expect(popupLeft(button, 200, true, 1000)).toBe(300)
  expect(popupLeft(button, 200, false, 1000, 'end')).toBe(300)
  expect(popupLeft(button, 200, true, 1000, 'end')).toBe(400)
  expect(popupLeft({ left: 10, right: 60 }, 200, true, 1000)).toBe(8)
  expect(popupLeft({ left: 950, right: 990 }, 200, false, 1000)).toBe(792)
})
