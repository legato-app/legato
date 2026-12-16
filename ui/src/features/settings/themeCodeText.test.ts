import { describe, expect, it } from 'vitest'
import { reviewText } from './themeCodeText'

describe('reviewText', () => {
  it('names the theme and says where its code runs', () => {
    const text = reviewText('Night', [])
    expect(text).toContain('“Night”')
    expect(text).toContain('cut off from the network')
    expect(text).not.toContain('It may also')
  })

  it('lists what it asks for in words, a theme-only permission too', () => {
    const text = reviewText('Night', ['player:read', 'lyrics:read'])
    expect(text).toContain('• See what plays and when it changes')
    expect(text).toContain('• See the lyrics of what plays')
    expect(text).not.toContain('lyrics:read')
  })
})
