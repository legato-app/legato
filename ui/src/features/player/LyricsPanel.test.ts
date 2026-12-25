import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { MenuEntry } from '../../shared/ui/ContextMenu'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', () => import('../../app/settingsForTests'))
vi.mock('../menusLater', () => ({ playerMenu: async () => [] }))
let menu: () => Promise<MenuEntry[]>
vi.mock('../../shared/ui/ContextMenu', async (real) => ({ ...(await real<typeof import('../../shared/ui/ContextMenu')>()), onMenu: (items: typeof menu) => (menu = items) && (() => {}) }))
let via: 'local' | 'youtube'
vi.mock('./store', async (real) => {
  const { usePlayer, ...rest } = await real<typeof import('./store')>()
  const now = () => ({ ...usePlayer.getState(), now: { title: 'Night Tide', artist: 'Halden Marsh', trackId: 7, via } })
  return { ...rest, usePlayer: Object.assign((pick: (state: ReturnType<typeof now>) => unknown) => pick(now()), usePlayer), useNowTrack: () => ({ id: 7, durationMs: 180_000, ids: {} }) }
})
const { api } = await import('../../shared/api')
const { LyricsPanel } = await import('./LyricsPanel')

/** Edit lyrics in the panel's menu as it opens: its question to the network still without an answer. */
const edit = async (from: typeof via) => {
  via = from
  renderToStaticMarkup(createElement(LyricsPanel, { onHide: () => {} }))
  return (await menu()).flatMap((entry) => (entry && typeof entry === 'object' && entry.label === 'Edit lyrics' ? [entry] : []))[0]
}

it('a file’s lyrics can be edited while the search has no answer, from what the file says', async () => {
  const asked = vi.spyOn(api, 'fileLyrics').mockResolvedValue(null)
  const entry = await edit('local')
  expect(entry).toBeDefined()
  entry.onSelect?.()
  expect(asked).toHaveBeenCalledWith(7)
})

it('a song that doesn’t play from a file has no lyrics to edit', async () => {
  expect(await edit('youtube')).toBeUndefined()
})
