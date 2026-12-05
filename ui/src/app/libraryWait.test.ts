import { expect, it } from 'vitest'
import { waitsForLibrary } from './libraryWait'

it('a library page waits for the first read, and only until the launch’s reads end', () => {
  expect(waitsForLibrary('home', false, false)).toBe(true)
  expect(waitsForLibrary('songs', true, false)).toBe(false)
  // The read failed: the page as before, never the mark for good.
  expect(waitsForLibrary('songs', false, true)).toBe(false)
  expect(waitsForLibrary('settings', false, false)).toBe(false)
})
