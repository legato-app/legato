import { expect, it } from 'vitest'
import type { HomeItem } from '../../shared/api'
import { byYourArtists } from './yourArtists'

const album = (title: string, line: string, by: HomeItem['by'] = []): HomeItem => ({ title, subtitle: line, art: null, track: null, list: { type: 'browse', id: `MPRE${title}` }, channel: null, by })
const titles = (items: HomeItem[]) => items.map((item) => item.title)

it('puts first the releases of the artists followed or in the library, by channel or by folded name', () => {
  const items = [
    album('a', 'Album • Tidewater'),
    album('b', 'Single • Björk Lund', [{ name: 'Björk Lund', channel: 'UCb' }]),
    album('c', 'Album • Renamed', [{ name: 'Renamed', channel: 'UCfollowed' }]),
    album('d', 'Album • Marlow Finch feat. Glass Harbour'),
    album('Album', 'Album • Nobody Known'),
  ]
  // The one just followed has no name yet: it is known by its channel, and matches no empty name.
  const { yours, others } = byYourArtists(items, [{ name: '', channel: 'UCfollowed' }, { name: 'GLASS HARBOUR', channel: null }], ['bjork lund', 'Album'])
  expect([titles(yours), titles(others)]).toEqual([['b', 'c', 'd'], ['a', 'Album']])
})

it('leaves the page as it is when nobody is known', () => {
  const items = [album('a', 'Album • Tidewater'), album('b', '')]
  expect(byYourArtists(items, [], [])).toEqual({ yours: [], others: items })
})
