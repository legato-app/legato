import { afterEach, describe, expect, it, vi } from 'vitest'
import { scroller } from './scrollMemory'

// No layout in tests: boxes with the sizes a browser would give.
const box = (height: number, pageBox = false) => ({ scrollHeight: height * 3, clientHeight: height, clientWidth: 300, hasAttribute: (name: string) => pageBox && name === 'data-page-scroll' })

describe('the box whose scroll a page remembers', () => {
  const shown = (...boxes: ReturnType<typeof box>[]) => {
    vi.stubGlobal('document', { querySelectorAll: () => boxes })
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'auto' }))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('is the list, even smaller than the page that scrolls around it', () => {
    const page = box(220, true)
    const list = box(156)
    shown(page, list)
    expect(scroller()).toBe(list)
  })

  it('is the page when nothing inside it scrolls', () => {
    const page = box(220, true)
    shown(page)
    expect(scroller()).toBe(page)
  })
})
