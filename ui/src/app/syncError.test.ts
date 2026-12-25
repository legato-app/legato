import { expect, it } from 'vitest'
import { syncError } from './syncError'

it('says what a sync could not read in plain words, the playlist named', () => {
  expect(syncError('youtube "Road trip: 2024": error sending request for url (https://x): operation timed out')).toBe('YouTube “Road trip: 2024”: The service took too long to answer: try again in a moment.')
  expect(syncError('Music server: dns error')).toBe('Music server: No internet connection: check your network, then try again.')
  expect(syncError('Liked Music: invalid type: null, expected a string at line 1 column 9')).toBe('Liked Music: Something went wrong: try again. If it comes back, copy the diagnostics (Settings › About) into a bug report')
  // The server's own words name it already; the app's own line is plain.
  expect(syncError("Your music server doesn't answer (timed out)")).toBe('Your music server doesn’t answer: check that it’s on and that its address is right')
  expect(syncError('YouTube Music won’t take 2 likes')).toBe('YouTube Music won’t take 2 likes')
})
