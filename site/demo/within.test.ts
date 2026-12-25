import { expect, it, vi } from 'vitest'
import { scrollWithin, wayTo } from './within'

it('moves a box only as far as what is asked for is out of sight', () => {
  expect(wayTo(20, 40, 0, 100)).toBe(0)
  expect(wayTo(-30, -10, 0, 100)).toBe(-30)
  expect(wayTo(120, 140, 0, 100)).toBe(40)
  // Taller than the box: its start.
  expect(wayTo(120, 400, 0, 100)).toBe(120)
  expect(wayTo(120, 140, 0, 100, true)).toBe(80)
})

it('scrolls the demo’s own boxes, never what is around them', () => {
  const box = (rect: object, overflow: string, parentElement: unknown = null) => ({ getBoundingClientRect: () => rect, scrollBy: vi.fn(), overflow, parentElement })
  vi.stubGlobal('getComputedStyle', ({ overflow }: { overflow: string }) => ({ overflow }))
  const page = box({ left: 0, right: 100, top: 0, bottom: 100 }, 'visible')
  const list = box({ left: 0, right: 100, top: 0, bottom: 50 }, 'auto', page)
  scrollWithin.call(box({ left: 0, right: 10, top: 60, bottom: 70 }, 'visible', list) as unknown as Element, { block: 'nearest' })
  expect(list.scrollBy).toHaveBeenCalledWith({ left: 0, top: 20, behavior: undefined })
  expect(page.scrollBy).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
