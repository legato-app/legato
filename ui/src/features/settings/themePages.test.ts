import { describe, expect, it } from 'vitest'
import { movePacer, themePageView } from './themePages'

describe('where a theme’s code may take the app', () => {
  it('opens pages known by their name only', () => {
    expect(themePageView('albums')).toEqual({ name: 'albums' })
    expect(themePageView('settings')).toBeNull()
    expect(themePageView('addons')).toBeNull()
    expect(themePageView('playlist')).toBeNull()
    expect(themePageView({ name: 'home' })).toBeNull()
  })

  it('moves the app once a second at most', () => {
    const pacer = movePacer()
    expect(pacer.allow(0)).toBe(true)
    expect(pacer.allow(500)).toBe(false)
    expect(pacer.allow(1000)).toBe(true)
    pacer.reset()
    expect(pacer.allow(1001)).toBe(true)
  })
})
