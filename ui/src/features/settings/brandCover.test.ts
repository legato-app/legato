import { describe, expect, it } from 'vitest'
import { brandCovered, type BrandElement, type TopElement } from './brandCover'

const top = (allowed = false): TopElement => ({ closest: () => (allowed ? {} : null) })
const brand = (left: number, top: number, width: number, height: number, inside: TopElement[] = []): BrandElement<TopElement> => ({ getBoundingClientRect: () => ({ left, top, width, height }), contains: (other) => inside.includes(other) })

describe('the logo covered', () => {
  it('is not when the logo itself is on top', () => {
    const own = top()
    expect(brandCovered([brand(10, 10, 100, 30, [own])], () => own, 1280, 720)).toBe(false)
  })

  it('is when a part of the page lies over even a corner of it', () => {
    const own = top()
    const cover = top()
    const logo = brand(10, 10, 100, 30, [own])
    expect(brandCovered([logo], (x) => (x > 80 ? cover : own), 1280, 720)).toBe(true)
  })

  it('is not by the app’s own things over it, nor off screen, nor when the logo has no size', () => {
    const own = top()
    expect(brandCovered([brand(10, 10, 100, 30, [own])], () => top(true), 1280, 720)).toBe(false)
    expect(brandCovered([brand(2000, 10, 100, 30)], () => top(), 1280, 720)).toBe(false)
    expect(brandCovered([brand(10, 10, 0, 30)], () => top(), 1280, 720)).toBe(false)
    expect(brandCovered([brand(10, 10, 100, 30)], () => null, 1280, 720)).toBe(false)
  })
})
