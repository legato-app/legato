import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { MenuItem } from '../../shared/ui/ContextMenu'
import ArrangeBar from './ArrangeBar'
import { focusOnceDrawn } from './handles'
import { hideSurface } from './session'

type ButtonProps = ComponentProps<'button'> & { 'data-show'?: string }
const { buttons, openMenu, code } = vi.hoisted(() => ({ buttons: [] as ButtonProps[], openMenu: vi.fn(), code: { layout: null as object | null } }))
const draft = { hidden: ['sidebar', 'topbar'], pages: {} }

vi.mock('../../app/arrangeDraft', () => ({ useArrangeDraft: (select: (s: object) => unknown) => select({ draft }) }))
vi.mock('../../app/settings', () => ({ useSettings: (select: (s: object) => unknown) => select({ settings: { themeLayouts: true } }) }))
vi.mock('../../app/themeCodeOutput', () => ({ useThemeCode: (select: (s: object) => unknown) => select({}), runningOutput: () => code }))
vi.mock('../../app/store', () => ({ useStore: (select: (s: object) => unknown) => select({ view: { name: 'home' } }) }))
vi.mock('../player/store', () => ({ usePlayer: (select: (s: object) => unknown) => select({ full: false }) }))
vi.mock('../plugins/host', () => ({ usePlugins: (select: (s: object) => unknown) => select({ list: [] }) }))
vi.mock('./ArrangeSurfaces', () => ({ ArrangeSurfaces: () => null }))
vi.mock('./ArrangeHeader', () => ({ HEADER_ART_ID: 'headerArt' }))
vi.mock('./handles', () => ({ focusOnceDrawn: vi.fn() }))
vi.mock('./shown', () => ({ ownersShown: () => [], headerHasHandle: () => false }))
vi.mock('./session', () => ({ useArrange: (select: (s: object) => unknown) => select({ history: { past: [], future: [] } }), hideSurface: vi.fn(), hidePart: vi.fn(), chooseHeader: vi.fn(), arrangeDefault: vi.fn(), discardArrangement: vi.fn(), finishArranging: vi.fn(), undoMove: vi.fn(), redoMove: vi.fn() }))
vi.mock('../../shared/ui/ContextMenu', () => ({ onMenu: () => () => {}, openMenu }))
vi.mock('../../shared/ui/Button', () => ({
  Button: (props: ButtonProps) => {
    buttons.push(props)
    return null
  },
}))

it('offers everything hidden under one Show button, whose menu brings back the one chosen', () => {
  renderToStaticMarkup(createElement(ArrangeBar))
  const show = buttons.filter((button) => button['data-show'] !== undefined)
  expect(show).toHaveLength(1)
  show[0].onClick?.({} as never)
  const entries = openMenu.mock.calls[0][1] as MenuItem[]
  expect(entries).toHaveLength(2)
  entries[1].onSelect?.()
  expect(hideSurface).toHaveBeenCalledWith('topbar', entries[1].label)
  expect(focusOnceDrawn).toHaveBeenCalledWith('[data-arrange="topbar"]')
})

it('says when the theme’s code arranges the app too, since its arrangement comes back after Done', () => {
  const said = 'This theme’s code arranges the app too'
  expect(renderToStaticMarkup(createElement(ArrangeBar))).not.toContain(said)
  code.layout = { v: 1, regions: { right: ['sidebar'] } }
  expect(renderToStaticMarkup(createElement(ArrangeBar))).toContain(said)
})
