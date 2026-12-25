import { afterEach, expect, it, vi } from 'vitest'
import { api, type HomeItem, type Shelf, type YtmMorePage } from '../../shared/api'
import { morePages } from './morePages'

const album = (title: string): HomeItem => ({ title, subtitle: 'Album', art: null, track: null, list: { type: 'browse', id: `MPRE${title}` }, channel: null, by: [] })
const shelf = (title: string, ...items: string[]): Shelf => ({ title, items: items.map(album), more: null })
const page = (next: string | null, ...shelves: Shelf[]): YtmMorePage => ({ shelves, next })
const more = { id: 'MPADUCtide', params: 'ggMI' }
const shown = (shelves: Shelf[]) => shelves.map(({ title, items }) => [title, ...items.map((item) => item.title)])

afterEach(() => vi.restoreAllMocks())

it('goes on page after page, each asked once, until one adds nothing', async () => {
  const asked = vi.spyOn(api, 'ytmMore').mockResolvedValueOnce(page('two', shelf('Albums', 'a', 'b'))).mockResolvedValueOnce(page('three', shelf('', 'b', 'c'))).mockResolvedValueOnce(page('four', shelf('', 'c')))
  const { getState } = morePages(more)
  await Promise.all([getState().read(), getState().read()])
  expect(asked.mock.calls).toEqual([[more, undefined]])
  await getState().read()
  expect(shown(getState().shelves)).toEqual([['Albums', 'a', 'b', 'c']])
  await getState().read()
  expect(getState().next).toBeNull()
  await getState().read()
  expect(asked).toHaveBeenCalledTimes(3)
})

it('keeps the shelves of a next page apart when they have a title', async () => {
  vi.spyOn(api, 'ytmMore').mockResolvedValueOnce(page('two', shelf('Quiet', 'a'))).mockResolvedValueOnce(page(null, shelf('Loud', 'b')))
  const { getState } = morePages(more)
  await getState().read()
  await getState().read()
  expect(shown(getState().shelves)).toEqual([['Quiet', 'a'], ['Loud', 'b']])
})

it('a refusal is not asked again by scrolling, only on demand, and keeps what was read', async () => {
  const asked = vi.spyOn(api, 'ytmMore').mockResolvedValueOnce(page('two', shelf('', 'a'))).mockRejectedValueOnce('refused').mockResolvedValueOnce(page(null, shelf('', 'b')))
  const { getState } = morePages(more)
  await getState().read()
  await getState().read()
  expect(getState().error).toBeTruthy()
  await getState().read()
  expect(asked).toHaveBeenCalledTimes(2)
  await getState().read(true)
  expect([getState().error, shown(getState().shelves)]).toEqual([undefined, [['', 'a', 'b']]])
})

it('nothing at all ends there', async () => {
  vi.spyOn(api, 'ytmMore').mockResolvedValue(page('two'))
  const { getState } = morePages(more)
  await getState().read()
  expect([getState().next, getState().shelves]).toEqual([null, []])
})
