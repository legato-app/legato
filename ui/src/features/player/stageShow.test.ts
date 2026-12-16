import { describe, expect, it } from 'vitest'
import { flipped, showsCover, stageShow } from './stageShow'

describe('stageShow', () => {
  it('keeps the saved setting on the PC', () => {
    expect(stageShow({ phone: false, saved: 'cover', song: 'a', video: true })).toBe('cover')
    expect(stageShow({ phone: false, saved: 'video', pick: { song: 'a', show: 'cover' }, song: 'a', video: true })).toBe('video')
  })

  it('is Auto on the phone whatever the saved setting', () => {
    expect(stageShow({ phone: true, saved: 'cover', song: 'a', video: true })).toBe('auto')
    expect(stageShow({ phone: true, saved: 'video', song: 'a', video: true })).toBe('auto')
  })

  it('follows the phone pick for its own song only', () => {
    const pick = { song: 'a', show: 'cover' as const }
    expect(stageShow({ phone: true, saved: 'auto', pick, song: 'a', video: true })).toBe('cover')
    expect(stageShow({ phone: true, saved: 'auto', pick, song: 'b', video: true })).toBe('auto')
  })

  it('reads Video as Auto on a song with no video of its own', () => {
    expect(stageShow({ phone: false, saved: 'video', song: 'a', video: false })).toBe('auto')
    expect(stageShow({ phone: true, saved: 'auto', pick: { song: 'a', show: 'cover' }, song: 'a', video: false })).toBe('cover')
  })
})

describe('showsCover', () => {
  it('shows the cover when picked or on a still upload', () => {
    expect(showsCover('cover', false)).toBe(true)
    expect(showsCover('auto', true)).toBe(true)
    expect(showsCover('auto', false)).toBe(false)
    expect(showsCover('auto', undefined)).toBe(false)
    expect(showsCover('video', true)).toBe(false)
  })

  it('flips to the other one', () => {
    expect(flipped(true)).toBe('video')
    expect(flipped(false)).toBe('cover')
  })
})
