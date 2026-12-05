import { describe, expect, it } from 'vitest'
import { fitScale, giveWay } from './recapFit'

describe('recap slide fit', () => {
  it('shrinks only what is taller than its room', () => {
    expect([fitScale(500, 400), fitScale(500, 500), fitScale(400, 500), fitScale(500, 0)]).toEqual([1, 1, 0.8, 1])
  })

  /** A slide of `height` px whose pieces each take `steps` px with them when they give way. */
  const slideOf = (room: number, height: number, steps: number[]) => {
    let left = height
    let gone = 0
    const scale = giveWay(room, () => left, steps.map((step) => () => ((left -= step), gone++)))
    return { scale, gone }
  }

  it('keeps every piece while the floor holds', () => {
    expect(slideOf(300, 400, [40, 40])).toEqual({ scale: 0.75, gone: 0 })
  })

  it('makes pieces give way until the rest stands at the floor or above, and no more', () => {
    expect(slideOf(300, 500, [40, 40, 40, 40, 40])).toEqual({ scale: 300 / 380, gone: 3 })
  })

  it('still shrinks when nothing is left to give', () => {
    expect(slideOf(200, 400, [40])).toEqual({ scale: 200 / 360, gone: 1 })
  })
})
