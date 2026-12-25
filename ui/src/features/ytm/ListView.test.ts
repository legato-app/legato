import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { YtmListPage } from '../../shared/api'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS })) }
})
vi.mock('../../shared/phone', async (real) => ({ ...(await real<typeof import('../../shared/phone')>()), usePhone: () => false, useLow: () => false }))
vi.mock('../library/TrackTable', () => ({ TrackTable: () => null }))
let page: YtmListPage
vi.mock('./answer', () => ({ NoAnswer: () => null, useAnswer: () => ({ answer: page, retry: () => {} }) }))
const { ListView } = await import('./ListView')

const drawn = (over: Partial<YtmListPage>) => {
  page = { title: 'Night Tide', kind: 'Album', by: [], year: 2020, about: null, art: null, tracks: [], complete: true, saveId: 'OLAK5uy_1', saved: false, account: '0', shelves: [], ...over }
  return renderToStaticMarkup(createElement(ListView, { list: { type: 'browse', id: 'MPREb_1' }, title: 'Night Tide' }))
}

it('says it when some of the list’s songs could not be read', () => {
  expect(drawn({ complete: false })).toContain('couldn’t be read')
  expect(drawn({})).not.toContain('couldn’t be read')
})

it('offers Save only with a state the account gave and the account it goes to', () => {
  expect(drawn({})).toMatch(/> Save</)
  expect(drawn({ saved: true })).toMatch(/> Saved</)
  for (const odd of [{ saved: null }, { saveId: null }, { account: null }]) expect(drawn(odd)).not.toMatch(/> Saved?</)
})
