import { expect, it } from 'vitest'
import { popupLeft, popupTop } from './popup'

it('lines a popup up with its button’s start or end, as the text is written, inside the window', () => {
  const button = { left: 400, right: 500 }
  expect(popupLeft(button, 200, false, 1000)).toBe(400)
  expect(popupLeft(button, 200, true, 1000)).toBe(300)
  expect(popupLeft(button, 200, false, 1000, 'end')).toBe(300)
  expect(popupLeft(button, 200, true, 1000, 'end')).toBe(400)
  expect(popupLeft({ left: 10, right: 60 }, 200, true, 1000)).toBe(8)
  expect(popupLeft({ left: 950, right: 990 }, 200, false, 1000)).toBe(792)
})

it('opens a popup under its button, above it when only there is room, and never past the window', () => {
  // Room below.
  expect(popupTop({ top: 100, bottom: 140 }, 400, 1000)).toEqual({ top: 146, maxHeight: 400 })
  // Room above only.
  expect(popupTop({ top: 500, bottom: 540 }, 400, 600)).toEqual({ bottom: 106, maxHeight: 400 })
  // Neither: the roomier side, cut to it.
  expect(popupTop({ top: 100, bottom: 140 }, 400, 300)).toEqual({ top: 146, maxHeight: 146 })
  expect(popupTop({ top: 200, bottom: 240 }, 400, 300)).toEqual({ bottom: 106, maxHeight: 186 })
})
