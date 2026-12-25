import { describe, expect, it } from 'vitest'
import { normalisation, normalise } from './normalisation'
import { DEFAULTS, sanitize } from './theme'

// Settings as an older version wrote them (the keys it knew), read by this one.
const read = (saved: object) => normalisation(sanitize({ ...DEFAULTS, ...saved }))

describe('Volume normalisation over the two settings it replaced', () => {
  it('is off by default', () => {
    expect(normalisation(DEFAULTS).on).toBe(false)
  })

  it('is on where either old setting was, at its level', () => {
    expect(read({ adaptiveSound: true, adaptiveLevel: -20, levelling: 'off' })).toEqual({ on: true, level: -20, album: false })
    expect(read({ adaptiveSound: true, adaptiveLevel: -11, levelling: 'track' })).toEqual({ on: true, level: -11, album: false })
    // Volume levelling aimed at -14 whatever Adaptive Sound's level said.
    expect(read({ adaptiveSound: false, adaptiveLevel: -20, levelling: 'track' })).toEqual({ on: true, level: -14, album: false })
    expect(read({ adaptiveSound: false, levelling: 'off' }).on).toBe(false)
  })

  it('keeps the album gain of who had picked Album, also after a new level', () => {
    const old = sanitize({ ...DEFAULTS, levelling: 'album' })
    expect(normalisation(old)).toEqual({ on: true, level: -14, album: true })
    expect(normalisation({ ...old, ...normalise(-20) })).toEqual({ on: true, level: -20, album: true })
  })

  it('writes what an older version on another PC understands', () => {
    // On: its Adaptive Sound at the same level. Off: both of its settings off.
    expect(normalise(-11)).toEqual({ adaptiveSound: true, adaptiveLevel: -11 })
    expect(normalise(null)).toEqual({ adaptiveSound: false, levelling: 'off' })
    for (const levelling of ['off', 'track', 'album'] as const) expect(normalisation({ ...DEFAULTS, adaptiveSound: true, levelling, ...normalise(null) }).on).toBe(false)
  })
})
