import { describe, expect, it } from 'vitest'
import { isFollowed } from './followed'

const page = { name: 'Glass Harbour', channel: 'UCpage', followId: 'UCuser' }

describe('an artist followed on the account', () => {
  it('is known by the page’s id or by its button’s', () => {
    expect(isFollowed([{ name: 'Glass Harbour', channel: 'UCpage' }], page)).toBe(true)
    // Just followed from here: no name yet.
    expect(isFollowed([{ name: '', channel: 'UCuser' }], page)).toBe(true)
    expect(isFollowed([{ name: 'Tidewater', channel: 'UC2' }], page)).toBe(false)
    expect(isFollowed([], page)).toBe(false)
  })

  it('is not said when the same name has another id, or none', () => {
    expect(isFollowed([{ name: 'glass harbour', channel: 'UCother' }], page)).toBeUndefined()
    expect(isFollowed([{ name: 'Glass Harbour', channel: null }], { ...page, channel: null })).toBeUndefined()
  })
})
