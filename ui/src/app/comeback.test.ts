import { describe, expect, it } from 'vitest'
import { isComeback } from './comeback'

describe('a start that is the user coming back', () => {
  it('is Android recreating the app, or the page loading again in a process that lived on', () => {
    expect(isComeback(true, false)).toBe(true)
    expect(isComeback(false, true)).toBe(true)
  })

  it('is not a launch from the home screen', () => {
    expect(isComeback(false, false)).toBe(false)
  })
})
