import { describe, expect, it } from 'vitest'
import { fitAt, fitBetween, placed, WHOLE } from './heroFit'
import type { Point } from './homography'

// A device from y 300 to 560, centred on a 390 px wide stage.
const device: Point[] = [[110, 320], [215, 300], [280, 530], [175, 560]]
const drawn = (above: number, below: number) => {
  const fit = fitBetween(device, 390, above, below)
  const heights = device.map((corner) => placed(fit, corner)[1])
  return { fit, top: Math.min(...heights), bottom: Math.max(...heights) }
}

describe('the hero scene under its text', () => {
  it('stays whole where the device already has room', () => {
    expect(drawn(280, 600).fit).toEqual(WHOLE)
  })

  it('goes under the text, smaller when the band leaves it too little room', () => {
    const { fit, top, bottom } = drawn(340, 600)
    expect(fit.scale).toBeCloseTo(1, 5)
    expect([top, bottom]).toEqual([340, 600])
    const tight = drawn(360, 560)
    expect(tight.fit.scale).toBeCloseTo(200 / 260, 5)
    expect(tight.top).toBeCloseTo(360, 5)
    expect(tight.bottom).toBeCloseTo(560, 5)
    // Still centred.
    expect(placed(tight.fit, [195, 0])[0]).toBeCloseTo(195, 5)
  })

  it('moves up from over the band', () => {
    const { fit, top, bottom } = drawn(200, 500)
    expect(fit.scale).toBe(1)
    expect([top, bottom]).toEqual([240, 500])
  })

  it('hides a device there is no room for, until the text has left', () => {
    const fit = fitBetween(device, 390, 450, 500)
    expect(fit.hidden).toBe(true)
    expect(fitAt(fit, 0).opacity).toBe(0)
    expect(fitAt(fit, 0.5)).toEqual({ x: 0, y: 0, scale: 1, opacity: 1 })
  })

  it('is whole again early in the move', () => {
    const fit = drawn(360, 560).fit
    expect(fitAt(fit, 0)).toEqual({ x: fit.x, y: fit.y, scale: fit.scale, opacity: 1 })
    expect(fitAt(fit, 0.35).scale).toBe(1)
    expect(fitAt(fit, 1)).toEqual({ x: 0, y: 0, scale: 1, opacity: 1 })
  })
})
