import { describe, expect, it } from 'vitest'
import { fitScale } from './recapFit'

describe('recap slide fit', () => {
  it('shrinks only what is taller than its room', () => {
    expect([fitScale(500, 400), fitScale(500, 500), fitScale(400, 500), fitScale(500, 0)]).toEqual([1, 1, 0.8, 1])
  })
})
