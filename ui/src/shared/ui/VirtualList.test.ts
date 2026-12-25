import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { VirtualList } from './VirtualList'

const zoom = vi.hoisted(() => ({ now: 1 }))
vi.mock('../textZoom', async (real) => ({ ...(await real<typeof import('../textZoom')>()), useTextZoom: () => zoom.now }))

const height = () => {
  const html = renderToStaticMarkup(createElement(VirtualList<string>, { items: ['a', 'b', 'c'], rowHeight: 64, children: (name) => name }))
  return Number(/height:(\d+)px/.exec(html)?.[1])
}

it('lays its rows out taller in a larger text, and as asked at the usual one', () => {
  expect(height()).toBe(3 * 64)
  zoom.now = 2
  // Two lines of the sidebar's library take 75 px then.
  expect(height()).toBeGreaterThanOrEqual(3 * 75)
})
