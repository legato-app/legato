import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileTags, LibraryTrack } from '../../shared/api'

vi.mock('../../app/settings', () => import('../../app/settingsForTests'))
const { readTags, albumInfo } = vi.hoisted(() => ({ readTags: vi.fn(), albumInfo: vi.fn() }))
vi.mock('../../shared/api', async (actual) => {
  const real = await actual<typeof import('../../shared/api')>()
  return { ...real, api: { ...real.api, readTags, albumInfo } }
})
const { byPlace, inAlbumOrder, placedRows, useAlbumPlaces } = await import('./albumOrder')

const song = (id: number, ids: LibraryTrack['ids'] = { local: `C:/m/${id}.flac` }): LibraryTrack => ({ id, title: `Song ${id}`, artist: 'Band', album: 'Seasons', durationMs: null, isrc: null, ids, added: id, addedAt: null })
const tags = (track: number | null, disc: number | null = null) => ({ track, disc }) as FileTags
const ids = (tracks: LibraryTrack[]) => tracks.map((t) => t.id)

beforeEach(() => {
  readTags.mockReset()
  albumInfo.mockReset().mockResolvedValue(null)
})

describe('an album of local files', () => {
  it('goes by disc then track number, the songs without one after, as they were', async () => {
    readTags.mockResolvedValue([tags(2, 2), tags(10), tags(null), tags(1, 2), tags(9, 1)])
    const album = [song(1), song(9, { youtube: 'y' }), song(2), song(3), song(4), song(5)]
    expect(ids(await inAlbumOrder(album))).toEqual([5, 2, 4, 1, 9, 3])
    expect(readTags).toHaveBeenCalledWith([1, 2, 3, 4, 5])
  })

  it('keeps the list as it is without local files, and when they can’t be read', async () => {
    const online = [song(2, { youtube: 'a' }), song(1, { youtube: 'b' })]
    expect(await inAlbumOrder(online)).toBe(online)
    expect(readTags).not.toHaveBeenCalled()
    readTags.mockImplementation(async () => { throw new Error('gone') })
    const files = [song(2), song(1)]
    expect(await inAlbumOrder(files)).toBe(files)
  })

  it('goes by the catalog’s list once its page has shown it, asked of what is kept only', async () => {
    readTags.mockResolvedValue([tags(1), tags(2), tags(3)])
    const slot = (number: number, libraryId: number | null) => ({ disc: 1, number, track: song(90 + number), libraryId })
    albumInfo.mockResolvedValue({ year: 2020, slots: [slot(1, 3), slot(2, null), slot(3, 1)] })
    expect(ids(await inAlbumOrder([song(1), song(2), song(3)]))).toEqual([3, 1, 2])
    expect(albumInfo).toHaveBeenCalledWith('Band', 'Seasons', [1, 2, 3], expect.any(String), true)
    albumInfo.mockRejectedValue(new Error('no'))
    expect(ids(await inAlbumOrder([song(3), song(2), song(1)]))).toEqual([3, 2, 1])
  })

  it('a slow disk or a network share: the songs are not waited for long, in the library’s order', async () => {
    vi.useFakeTimers()
    readTags.mockReturnValue(new Promise(() => {}))
    const files = [song(2), song(1)]
    let played: LibraryTrack[] | undefined
    void inAlbumOrder(files).then((songs) => (played = songs))
    await vi.advanceTimersByTimeAsync(1_000)
    vi.useRealTimers()
    expect(played).toBe(files)
  })

  it('its page shows no row before the files are read, those that need no reading at once', () => {
    const Page = ({ tracks }: { tracks: LibraryTrack[] }) => createElement('p', null, useAlbumPlaces(tracks) ? 'rows' : 'none yet')
    const shown = (tracks: LibraryTrack[]) => renderToStaticMarkup(createElement(Page, { tracks }))
    expect(shown([song(1), song(2)])).toBe('<p>none yet</p>')
    expect([shown([song(1)]), shown([song(1, { youtube: 'a' }), song(2, { youtube: 'b' })])]).toEqual(['<p>rows</p>', '<p>rows</p>'])
  })

  it('shows the files’ own numbers once every song has one', () => {
    const album = [song(1), song(2)]
    const places = new Map([[1, { disc: 2, number: 4 }], [2, { disc: 1, number: 7 }]])
    const page = placedRows(byPlace(album, places), places)
    expect(page?.rows.map((r) => [r.disc, r.number, 'mine' in r && r.mine.id])).toEqual([[1, 7, 2], [2, 4, 1]])
    expect(page?.discs).toBe(2)
    expect(placedRows([...album, song(3)], places)).toBeNull()
  })
})
