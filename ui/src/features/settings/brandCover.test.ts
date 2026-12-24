import { readdirSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { brandCovered, type BrandElement, type TopElement } from './brandCover'

const src = new URL('../../', import.meta.url)
const drawings = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && readFileSync(new URL(file, src), 'utf8').includes('data-brand-drawing=""'))

const top = (allowed = false): TopElement => ({ closest: () => (allowed ? {} : null) })
const brand = (left: number, top: number, width: number, height: number, inside: TopElement[] = [], drawing = false): BrandElement<TopElement> => ({ getBoundingClientRect: () => ({ left, top, width, height }), contains: (other) => inside.includes(other), querySelector: (selector) => (drawing && selector === ':scope > [data-brand-drawing]' ? {} : null) })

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

  it('is not when the page lands over its loading mark, but still is when the logo is covered meanwhile', () => {
    const own = top()
    const page = top()
    const loading = brand(600, 300, 80, 80, [], true)
    expect(brandCovered([loading], () => page, 1280, 720)).toBe(false)
    expect(brandCovered([loading, brand(10, 10, 100, 30, [own])], () => page, 1280, 720)).toBe(true)
  })

  it('leaves out the loading mark alone: nothing else of the app is marked as drawing itself', () => {
    expect(renderToStaticMarkup(createElement(LoadingMark, { kind: 'test' }))).toMatch(/<span[^>]* data-brand=""[^>]*><svg[^>]* data-brand-drawing=""/)
    expect(drawings).toEqual(['shared/ui/LoadingMark.tsx'])
  })
})
