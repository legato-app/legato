import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryPlaylist, type PlaylistEdit } from '../../shared/api'
import { removePositions, removeTrackFromPlaylist } from './edits'

const ID = 5
const playlist = (custom: boolean): LibraryPlaylist => ({ id: ID, source: 'local', sourceId: 'mine', name: 'Road', trackCount: 5, custom, newestFirst: false, orderManual: false })
const undo = () => useStore.getState().toasts.at(-1)!.action!.run()

describe('songs out of a playlist', () => {
  // Rust's side: the rows it would hold.
  let rows: number[]
  const asked = vi.spyOn(api, 'editPlaylist')
  const read = vi.spyOn(api, 'libraryChanges')
  beforeEach(() => {
    rows = [10, 11, 10, 12, 13]
    useStore.setState({ playlists: [playlist(true)], raw: { playlists: [playlist(true)], orders: { [ID]: rows } }, orders: { [ID]: rows }, toasts: [], error: undefined })
    asked.mockReset().mockImplementation(async (edit: PlaylistEdit) => {
      if (edit.type === 'removeMany') rows = rows.filter((_, row) => !edit.positions.includes(row))
      if (edit.type === 'removeTrack') rows = rows.filter((track) => track !== edit.trackId)
      if (edit.type === 'putBack') for (const [row, track] of edit.rows) rows = rows.toSpliced(row, 0, track)
      return null
    })
    read.mockReset().mockImplementation(async () => ({ tracks: [], gone: [], playlists: [], playlistsGone: [], orders: { [ID]: rows }, merged: [], history: false }))
    vi.spyOn(api, 'notFound').mockResolvedValue([])
  })
  afterEach(() => useStore.setState({ toasts: [] }))

  it('many at once: one edit and one read, and as much for Undo, which gives the same order back', async () => {
    await removePositions(ID, [4, 0, 1, 1, 99])
    expect(useStore.getState().orders[ID]).toEqual([10, 12])
    expect([asked.mock.calls.length, read.mock.calls.length]).toEqual([1, 1])
    undo()
    await vi.waitFor(() => expect(useStore.getState().orders[ID]).toEqual([10, 11, 10, 12, 13]))
    expect([asked.mock.calls.length, read.mock.calls.length]).toEqual([2, 2])
  })

  it('a song in it twice comes back in both places', async () => {
    await removeTrackFromPlaylist(ID, 10)
    expect(rows).toEqual([11, 12, 13])
    undo()
    await vi.waitFor(() => expect(rows).toEqual([10, 11, 10, 12, 13]))
  })

  it('the read after it failed: Undo is still there', async () => {
    read.mockRejectedValueOnce('database is locked')
    await removePositions(ID, [1])
    expect(useStore.getState().toasts.map((t) => [t.kind, t.action?.label])).toEqual([['error', undefined], ['removed', 'Undo']])
  })

  it('refused: said, nothing to undo', async () => {
    asked.mockRejectedValueOnce('Playlist not found')
    await removePositions(ID, [1])
    expect(useStore.getState().toasts.map((t) => t.kind)).toEqual(['error'])
    expect(rows).toHaveLength(5)
  })
})
