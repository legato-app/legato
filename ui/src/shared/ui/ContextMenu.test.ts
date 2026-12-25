import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeMenu, escapeMenu, menuOpen, openMenu, tidy, type MenuEntry } from './ContextMenu'

describe('tidy', () => {
  it('drops falsy entries and stray separators', () => {
    const a = { label: 'A' }
    const b = { label: 'B' }
    expect(tidy(['-', a, false, '-', '', '-', null, b, 0, '-', undefined])).toEqual([a, '-', b])
    expect(tidy(['-', false])).toEqual([])
  })
})

describe('openMenu with items still loading', () => {
  vi.stubGlobal('Element', class {})
  vi.stubGlobal('document', { activeElement: null })
  const click = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 10, clientY: 20, target: null }) as unknown as MouseEvent
  const later = () => {
    let give: (items: MenuEntry[]) => void = () => {}
    return { items: new Promise<MenuEntry[]>((resolve) => (give = resolve)), give }
  }
  afterEach(closeMenu)

  it('takes the right-click at once and opens when the items come', async () => {
    const e = click()
    const { items, give } = later()
    openMenu(e, items)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(menuOpen()).toBe(false)
    give([{ label: 'A' }])
    await items
    expect(menuOpen()).toBe(true)
  })

  it('stays shut when the menu was closed before they came', async () => {
    const { items, give } = later()
    openMenu(click(), items)
    closeMenu()
    give([{ label: 'A' }])
    await items
    expect(menuOpen()).toBe(false)
  })
})

describe('Esc in a menu', () => {
  const opened = (isConnected: boolean) => {
    const focus = vi.fn()
    vi.stubGlobal('Element', class {})
    vi.stubGlobal('document', { activeElement: { isConnected, focus } })
    openMenu({ preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 10, clientY: 20, target: null } as unknown as MouseEvent, [{ label: 'A' }])
    escapeMenu()
    return focus
  }

  it('gives the focus back to what had it', () => {
    expect(opened(true)).toHaveBeenCalledOnce()
    expect(menuOpen()).toBe(false)
  })

  it('leaves it be when that is gone', () => {
    expect(opened(false)).not.toHaveBeenCalled()
  })
})
