import { describe, expect, it } from 'vitest'
import { moveHome, sanitizeHome } from '../../shared/theme/theme'
import { homeOrder } from './homeOrder'

const untouched = sanitizeHome(undefined)
const shown = (sections: typeof untouched) => sections.filter((section) => section.on).map((section) => section.id)

describe('homeOrder', () => {
  it('nothing played, signed in: YouTube Music’s shelves first, no week, the rest as it was', () => {
    const before = structuredClone(untouched)
    expect(shown(homeOrder(untouched, { plays: false, signedIn: true }))).toEqual(['youtube', 'quick', 'mixes', 'recent', 'playlists', 'added'])
    expect(untouched).toEqual(before)
  })

  it('nothing played, signed out: no week, nothing moved', () => {
    expect(shown(homeOrder(untouched, { plays: false, signedIn: false }))).toEqual(['quick', 'mixes', 'recent', 'playlists', 'youtube', 'added'])
  })

  it('from the first play on, the saved layout', () => {
    expect(homeOrder(untouched, { plays: true, signedIn: true })).toBe(untouched)
  })

  it('leaves alone a layout the user arranged: a section moved, or one turned on or off', () => {
    const moved = moveHome(untouched, 'mixes', 1)
    const hidden = untouched.map((section) => (section.id === 'recent' ? { ...section, on: false } : section))
    for (const own of [moved, hidden]) expect(homeOrder(own, { plays: false, signedIn: true })).toBe(own)
  })
})
