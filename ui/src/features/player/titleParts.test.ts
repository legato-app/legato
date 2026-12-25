import { expect, it } from 'vitest'
import { arrangeParts, pagePartIds } from '../../shared/theme/layout'
import { titleLines } from './titleParts'

const lines = (order?: string[], hidden?: string[]) => titleLines(arrangeParts({ order, hidden }, pagePartIds('nowPlaying')))

it('draws the artists, the album and the source on one line, the peeks under the tabs', () => {
  expect(lines()).toEqual({ head: [['from'], ['title'], ['artists', 'album', 'readout']], foot: ['lyrics', 'next'] })
})

it('keeps a theme’s order: parts that no longer follow one another each have their line', () => {
  expect(lines(['artists', 'title', 'album', 'readout', 'next', 'lyrics', 'from'])).toEqual({ head: [['artists'], ['title'], ['album', 'readout'], ['next'], ['lyrics'], ['from']], foot: [] })
  expect(lines(['next', 'from', 'title', 'artists', 'album', 'readout', 'lyrics'])).toEqual({ head: [['next'], ['from'], ['title'], ['artists', 'album', 'readout']], foot: ['lyrics'] })
})

it('leaves out what is hidden', () => {
  expect(lines(undefined, ['from', 'album', 'lyrics', 'next'])).toEqual({ head: [['title'], ['artists', 'readout']], foot: [] })
})
