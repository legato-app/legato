import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryPlaylist, type PlaylistEdit } from '../../shared/api'
import { addToPlaylist, removeRows, removeTrackFromPlaylist } from './edits'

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
      if (edit.type === 'removeMany') rows = rows.filter((_, row) => !edit.rows.some(([position]) => position === row))
      if (edit.type === 'removeTrack') rows = rows.filter((track) => track !== edit.trackId)
      if (edit.type === 'putBack') for (const [row, track] of edit.rows) rows = rows.toSpliced(row, 0, track)
      return null
    })
    read.mockReset().mockImplementation(async () => ({ tracks: [], gone: [], playlists: [], playlistsGone: [], orders: { [ID]: rows }, merged: [], history: false }))
    vi.spyOn(api, 'notFound').mockResolvedValue([])
  })
  afterEach(() => useStore.setState({ toasts: [] }))

  it('many at once: one edit and one read, and as much for Undo, which gives the same order back', async () => {
    expect(await removeRows(ID, [[4, 13], [0, 10], [1, 11]])).toBe(true)
    // The songs as seen on screen, for Rust to check against its own rows.
    expect(asked).toHaveBeenCalledWith({ type: 'removeMany', id: ID, rows: [[0, 10], [1, 11], [4, 13]] })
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
    await removeRows(ID, [[1, 11]])
    expect(useStore.getState().toasts.map((t) => [t.kind, t.action?.label])).toEqual([['error', undefined], ['removed', 'Undo']])
  })

  it('refused, the list on screen was old: said, nothing to undo, and the list is read again', async () => {
    asked.mockRejectedValueOnce('This playlist has just changed: nothing was removed')
    rows = [10, 12]
    expect(await removeRows(ID, [[1, 11]])).toBe(false)
    expect(useStore.getState().toasts).toMatchObject([{ kind: 'error', text: 'This playlist has just changed: nothing was removed, try again' }])
    expect(useStore.getState().orders[ID]).toEqual([10, 12])
  })

  it('two removals worded alike keep an Undo each', async () => {
    await removeRows(ID, [[0, 10], [1, 11]])
    await removeRows(ID, [[1, 12], [2, 13]])
    const [first, second] = useStore.getState().toasts
    expect(second.text).toBe(first.text)
    second.action!.run()
    first.action!.run()
    await vi.waitFor(() => expect(rows).toEqual([10, 11, 10, 12, 13]))
  })

  it('Open on a playlist deleted since the message: the page stays', async () => {
    useStore.setState({ view: { name: 'songs' }, orders: { [ID]: [] } })
    await addToPlaylist(ID, [10])
    const { run } = useStore.getState().toasts.at(-1)!.action!
    useStore.setState({ raw: { playlists: [], orders: {} }, playlists: [] })
    run()
    expect(useStore.getState().view).toEqual({ name: 'songs' })
  })
})
