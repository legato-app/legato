import { expect, it, vi } from 'vitest'
import type { HomeItem } from '../../shared/api'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('./YouTubeCard', () => ({ YouTubeCard: () => null }))
const { joined } = await import('./AccountLibrary')

const saved = (title: string, id: string): HomeItem => ({ title, subtitle: '', art: null, list: id.startsWith('UC') ? null : { type: 'browse', id }, track: null, channel: id.startsWith('UC') ? id : null, by: [] })

it('shows each album or artist once, whatever moved between two pages, two of one name both kept', () => {
  const pages = [
    { items: [saved('Night Tide', 'MPREb_1'), saved('Echo', 'UC1')], next: 'T2' },
    { items: [saved('Night Tide', 'MPREb_1'), saved('Echo', 'UC2')], next: null },
  ]
  expect(joined(pages).map(({ title, list, channel }) => [title, channel ?? (list?.type === 'browse' && list.id)])).toEqual([
    ['Night Tide', 'MPREb_1'],
    ['Echo', 'UC1'],
    ['Echo', 'UC2'],
  ])
})
