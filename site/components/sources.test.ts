import { expect, it } from 'vitest'
import { COPIES } from './copies'

it('each source says how it comes in and how it plays on the same card, in every language', () => {
  for (const [code, { playback }] of Object.entries(COPIES)) {
    expect(playback.connect, code).toHaveLength(8)
    // YouTube's card is named after both its players; the others carry one name.
    expect(playback.connect.slice(1, playback.rows.length).map(([name]) => name), code).toEqual(playback.rows.slice(1).map(([name]) => name))
  }
})
