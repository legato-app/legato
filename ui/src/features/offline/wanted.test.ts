import { describe, expect, it, vi } from 'vitest'
import type { LibraryPlaylist, LibraryTrack } from '../../shared/api'
import { sanitize } from '../../shared/theme/theme'
import { albumSongsToKeep, keptKeys, offlineSender, wantedItems } from './wanted'

const song = (id: number, ids: LibraryTrack['ids'], album = 'Été', artist = 'Ana') => ({ id, ids, album, artist, title: `Song ${id}` }) as LibraryTrack

const tracks = [song(1, { server: 's1:a' }), song(2, { youtube: 'y' }), song(3, { server: 's1:b', local: 'C:/b.mp3' }), song(4, { server: 's1:c' }, 'Other'), song(5, { server: 's1:d' }, 'ete', 'ANA feat. Bo')]

const playlist = (id: number, source: string, sourceId: string, custom = false) => ({ id, source, sourceId, custom }) as LibraryPlaylist
const playlists = [playlist(7, 'server', 's1:p7'), playlist(8, 'local', '', true)]

describe('what is kept offline', () => {
  it('takes an album by its folded names, only the server songs with no file here', () => {
    expect(albumSongsToKeep(tracks, { album: 'ETE', artist: 'ana' }).map((track) => track.id)).toEqual([1, 5])
    expect(albumSongsToKeep(tracks, { album: 'Nowhere', artist: 'Ana' })).toEqual([])
  })

  it('lists each song of the kept playlists and albums once', () => {
    expect(wantedItems(tracks, { 7: [4, 1, 3, 2, 99] }, playlists, ['server:s1:p7', 'custom:8'], [{ album: 'Été', artist: 'Ana' }])).toEqual(['s1:c', 's1:a', 's1:d'])
    expect(wantedItems(tracks, {}, [], [], [])).toEqual([])
  })

  it('turns the ids an older build saved into playlist keys, and forgets what is gone for good', () => {
    const old = sanitize({ keptPlaylists: [7, 8, 99, -1, 1.5] }).keptPlaylists
    expect(old).toEqual(['id:7', 'id:8', 'id:99'])
    expect(keptKeys(old, playlists)).toEqual(['server:s1:p7', 'custom:8'])
    // A server's playlist away for now stays kept; one made here and deleted doesn't, its id being free again.
    expect(keptKeys(['server:s1:away', 'custom:3'], playlists)).toEqual(['server:s1:away'])
  })
})

describe('the sender of the kept list', () => {
  it('sends nothing before the library is loaded, then only what changed or failed', async () => {
    let loaded = false
    let items: string[] = []
    const send = vi.fn().mockResolvedValue(undefined)
    let mobileData = false
    const sync = offlineSender({ loaded: () => loaded, wanted: () => items, mobileData: () => mobileData, send })
    await sync()
    expect(send).not.toHaveBeenCalled()
    loaded = true
    items = ['s1:a']
    await sync()
    await sync()
    expect(send).toHaveBeenCalledTimes(1)
    items = []
    send.mockRejectedValueOnce(new Error('not now'))
    await expect(sync()).rejects.toThrow('not now')
    await sync()
    expect(send.mock.calls.map(([list]) => list)).toEqual([['s1:a'], [], []])
    // The same list goes again when mobile data is allowed.
    mobileData = true
    await sync()
    expect(send).toHaveBeenLastCalledWith([], true)
  })
})
