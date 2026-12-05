import { describe, expect, it } from 'vitest'
import { pageSource } from './pageSource'
import { PHONE_FOLDED } from './phoneFold'

describe('phone-folded settings groups', () => {
  it('names groups the settings page has', () => {
    const page = pageSource()
    for (const id of PHONE_FOLDED) expect(page.includes(`<Group title={msg('${id}')}`), id).toBe(true)
  })
})
