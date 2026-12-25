import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type LibraryPlaylist, type LibraryTrack } from '../shared/api'
import { playlistSongs, useStore } from './store'

const list = (id: number, custom: boolean, sourceId: string): LibraryPlaylist => ({ id, source: custom ? 'local' : 'youtube', sourceId, name: 'Liked Music', trackCount: 2, custom, likes: custom, newestFirst: !custom, orderManual: false })
const song = (id: number): LibraryTrack => ({ id, added: id, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })

describe('library read with both Liked Music lists', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows one, with yours folded in; the like button still sees both', async () => {
    const offline = { connected: false } as Awaited<ReturnType<typeof api.sourcesStatus>>['youtube']
    vi.spyOn(api, 'sourcesStatus').mockResolvedValue({ youtube: offline })
    vi.spyOn(api, 'library').mockResolvedValue({ tracks: [1, 2, 3].map(song), playlists: [list(1, false, 'LM'), list(2, true, 'custom-a')], orders: { 1: [1, 2], 2: [3] }, merged: [] })
    vi.spyOn(api, 'playStats').mockResolvedValue({})
    vi.spyOn(api, 'notFound').mockResolvedValue([])
    vi.spyOn(api, 'playlistTracks').mockImplementation(async (id) => (id === 1 ? [song(1), song(2)] : [song(3)]))
    await useStore.getState().refresh()
    const s = useStore.getState()
    expect(s.playlists.map((p) => [p.id, p.trackCount])).toEqual([[1, 3]])
    expect(s.orders[1]).toEqual([3, 1, 2])
    expect(s.raw.playlists).toHaveLength(2)
    expect((await playlistSongs(1)).map((t) => t.id)).toEqual([3, 1, 2])
    // An old link to yours opens the one shown.
    useStore.getState().go({ name: 'playlist', id: 2 })
    expect(useStore.getState().view).toEqual({ name: 'playlist', id: 1 })
  })
})

describe('an action whose library read fails', () => {
  afterEach(() => vi.restoreAllMocks())

  it('went through all the same: no longer busy, and the error is said', async () => {
    vi.spyOn(api, 'editPlaylist').mockResolvedValue(7)
    vi.spyOn(api, 'libraryChanges').mockRejectedValue('database is locked')
    expect(await useStore.getState().editPlaylist({ type: 'create', name: 'Road' })).toBe(7)
    expect(useStore.getState()).toMatchObject({ busy: false, error: 'database is locked' })
  })

  it('keeps the error of the action itself', async () => {
    vi.spyOn(api, 'editPlaylist').mockRejectedValue('Playlist not found')
    vi.spyOn(api, 'libraryChanges').mockRejectedValue('database is locked')
    expect(await useStore.getState().editPlaylist({ type: 'delete', id: 7 })).toBeNull()
    expect(useStore.getState()).toMatchObject({ busy: false, error: 'Playlist not found' })
  })
})

describe('a sync of several minutes', () => {
  afterEach(() => vi.restoreAllMocks())

  it('still counts as running once a shorter action ends', async () => {
    let end: (report: Awaited<ReturnType<typeof api.sync>>) => void = () => {}
    vi.spyOn(api, 'sync').mockReturnValue(new Promise((done) => (end = done)))
    vi.spyOn(api, 'editPlaylist').mockResolvedValue(7)
    vi.spyOn(api, 'libraryChanges').mockRejectedValue('not read here')
    vi.spyOn(api, 'library').mockRejectedValue('not read here')
    vi.spyOn(api, 'sourcesStatus').mockRejectedValue('not read here')
    const synced = useStore.getState().sync({ auto: true })
    await useStore.getState().editPlaylist({ type: 'create', name: 'Road' })
    expect(useStore.getState().busy).toBe(true)
    // The automatic one: only the lists that may have changed.
    expect(api.sync).toHaveBeenCalledWith(true)
    end({ playlists: 1, errors: [], refused: false, likesGivenUp: 0 })
    await synced
    expect(useStore.getState().busy).toBe(false)
  })
})

describe('an import that ends', () => {
  const LINK = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'
  afterEach(() => {
    vi.restoreAllMocks()
    useStore.setState({ toasts: [] })
  })

  /** A Spotify link's import, `meanwhile` done before its answer, asked from the Add music page or as `from` leaves the app. */
  async function importing(meanwhile: () => void, truncated = false, from = () => {}) {
    let answer: (made: Awaited<ReturnType<typeof api.importSpotifyLink>>) => void = () => {}
    vi.spyOn(api, 'importSpotifyLink').mockReturnValue(new Promise((done) => (answer = done)))
    vi.spyOn(api, 'onImportProgress').mockResolvedValue(() => {})
    vi.spyOn(api, 'sourcesStatus').mockResolvedValue({ youtube: { connected: false } } as Awaited<ReturnType<typeof api.sourcesStatus>>)
    vi.spyOn(api, 'library').mockResolvedValue({ tracks: [], playlists: [list(9, false, 'road')], orders: {}, merged: [] })
    vi.spyOn(api, 'playStats').mockResolvedValue({})
    vi.spyOn(api, 'notFound').mockResolvedValue([])
    vi.spyOn(api, 'playlistTracks').mockResolvedValue([])
    useStore.setState({ view: { name: 'add' }, search: { q: 'link', n: 4, pick: { id: 1, title: 'T', artist: 'A' } }, toasts: [] })
    from()
    // Another job at work, its toast up.
    useStore.getState().notify('Sending…', { sticky: true, action: { label: 'Cancel', run: () => {} } })
    const done = useStore.getState().importSpotify(LINK)
    meanwhile()
    answer({ playlistId: 9, name: 'Road', tracks: 3, playable: 3, truncated, unsearched: 0 })
    await done
    return useStore.getState()
  }

  it('says how many songs of a long list were left out', async () => {
    vi.spyOn(api, 'onImportProgress').mockResolvedValue(() => {})
    vi.spyOn(api, 'importSongList').mockResolvedValue({ playlistId: 9, name: 'Road', songs: 2500, found: 2000, missing: [], unsearched: 0, leftOut: 500 })
    vi.spyOn(api, 'library').mockResolvedValue({ tracks: [], playlists: [], orders: {}, merged: [] })
    vi.spyOn(api, 'playStats').mockResolvedValue({})
    vi.spyOn(api, 'notFound').mockResolvedValue([])
    useStore.setState({ toasts: [] })
    await useStore.getState().importSongList('', null, 'C:\\road.m3u')
    expect(useStore.getState().toasts.map((toast) => toast.text)).toContain('Songs left out, too many to look up at once: 500')
  })

  it('says the network is down, never that YouTube has none of a list it was not asked about', async () => {
    vi.spyOn(api, 'onImportProgress').mockResolvedValue(() => {})
    const list = vi.spyOn(api, 'importSongList')
    const said = async (unsearched: number, whyUnsearched?: string) => {
      list.mockResolvedValue({ playlistId: null, name: 'Road', songs: 2, found: 0, missing: [], unsearched, whyUnsearched, leftOut: 0 })
      useStore.setState({ toasts: [] })
      await useStore.getState().importSongList('', null, 'C:\\road.m3u')
      return useStore.getState().toasts.at(-1)?.text
    }
    expect(await said(2, 'error sending request for url (https://music.youtube.com/): client error (Connect): dns error')).toBe('No internet connection: check your network, then try again.')
    expect(await said(2, 'YouTube search → 500 Internal Server Error')).toMatch(/trouble right now: try again later\.$/)
    expect(await said(2)).toMatch(/^YouTube limited the searches/)
    expect(await said(0)).toBe('None of the 2 songs were found on YouTube')
  })

  it('opens its playlist while the user waits for it, and says it last', async () => {
    const { view, toasts } = await importing(() => {}, true)
    expect(view).toEqual({ name: 'playlist', id: 9 })
    expect(toasts.at(-1)).toMatchObject({ text: 'Imported “Road”: 3 songs', action: undefined })
  })

  it('leaves the page opened since alone, and offers the playlist after its other messages', async () => {
    const { view, toasts } = await importing(() => useStore.getState().go({ name: 'albums' }), true)
    expect(view).toEqual({ name: 'albums' })
    toasts.at(-1)!.action!.run()
    expect(useStore.getState().view).toEqual({ name: 'playlist', id: 9 })
  })

  it('leaves a search made since alone', async () => {
    const { view } = await importing(() => useStore.getState().searchFor('daft punk'))
    expect(view).toEqual({ name: 'search' })
  })

  it('opens it on the Search page too once the version picker was left: no new search', async () => {
    // SearchView's endPick.
    const { view } = await importing(() => useStore.setState((s) => ({ search: s.search && { ...s.search, pick: undefined } })))
    expect(view).toEqual({ name: 'playlist', id: 9 })
  })

  /** On Albums, then a search made there. */
  const searched = (q: string) => () => {
    useStore.setState({ view: { name: 'albums' }, back: [], fwd: [], search: null })
    useStore.getState().searchFor(q)
  }

  it('leaves no empty Search page behind a pasted link: Back goes where the user came from, Forward to the playlist', async () => {
    let asked = 0
    await importing(() => (asked = useStore.getState().search!.n), false, searched(LINK))
    expect(useStore.getState()).toMatchObject({ view: { name: 'playlist', id: 9 }, search: null })
    useStore.getState().goBack()
    expect(useStore.getState()).toMatchObject({ view: { name: 'albums' }, back: [] })
    useStore.getState().goForward()
    expect(useStore.getState().view).toEqual({ name: 'playlist', id: 9 })
    // The page answers a number once: never this one again.
    useStore.getState().searchFor('daft punk')
    expect(useStore.getState().search!.n).toBeGreaterThan(asked)
  })

  it('finds the search the link was pasted over, one link or two', async () => {
    let typed: unknown
    await importing(() => {}, false, () => {
      searched('daft punk')()
      typed = useStore.getState().search
      useStore.getState().searchFor(LINK.replace('M5M', 'M5N'))
      useStore.getState().searchFor(LINK)
    })
    expect(useStore.getState()).toMatchObject({ view: { name: 'playlist', id: 9 }, back: [{ name: 'albums' }, { name: 'search' }] })
    expect(useStore.getState().search).toBe(typed)
    useStore.getState().goBack()
    expect(useStore.getState()).toMatchObject({ view: { name: 'search' }, query: 'daft punk' })
  })

  it('keeps the results page further back when the link is pasted from another page', async () => {
    await importing(() => {}, false, () => {
      searched('daft punk')()
      useStore.getState().go({ name: 'artists' })
      useStore.getState().searchFor(LINK)
    })
    expect(useStore.getState()).toMatchObject({ back: [{ name: 'albums' }, { name: 'search' }, { name: 'artists' }], search: { q: 'daft punk' } })
  })

  it('takes the link’s page out of Forward after a Back during the import', async () => {
    await importing(() => useStore.getState().goBack(), false, searched(LINK))
    expect(useStore.getState()).toMatchObject({ view: { name: 'albums' }, back: [], fwd: [], search: null })
  })

  it('goes on to the playlist for the user who came back to the link’s page', async () => {
    await importing(() => {
      useStore.getState().go({ name: 'artists' })
      useStore.getState().go({ name: 'search' })
    }, false, searched(LINK))
    expect(useStore.getState()).toMatchObject({ view: { name: 'playlist', id: 9 }, search: null })
  })

  it('keeps the results under a link pasted elsewhere than the search bar', async () => {
    await importing(() => {}, false, searched('daft punk'))
    expect(useStore.getState()).toMatchObject({ back: [{ name: 'albums' }, { name: 'search' }], search: { q: 'daft punk' } })
  })
})

describe('an import the user cancels', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useStore.setState({ toasts: [] })
  })

  it('stays canceled when the request still on its way fails after it', async () => {
    let fail: (why: string) => void = () => {}
    vi.spyOn(api, 'importLink').mockReturnValue(new Promise((_, failed) => (fail = failed)))
    vi.spyOn(api, 'importLinkStop').mockResolvedValue()
    vi.spyOn(api, 'onImportProgress').mockResolvedValue(() => {})
    vi.spyOn(api, 'libraryChanges').mockRejectedValue('not read here')
    useStore.setState({ toasts: [], error: undefined })
    const ended = useStore.getState().importLink('https://www.deezer.com/playlist/1234567', 'deezer')
    useStore.getState().toasts.at(-1)!.action!.run()
    fail('error sending request')
    expect(await ended).toBe('canceled')
    expect(useStore.getState().toasts.at(-1)).toMatchObject({ text: 'Import canceled' })
    expect(useStore.getState().error).not.toBe('error sending request')
  })

  it.each([
    ['a list from a file or pasted', 'importSongList', () => useStore.getState().importSongList('', null, 'C:\\road.m3u'), 'Importing “Road”… 40 of 200', false],
    ['a Spotify playlist’s link', 'importSpotifyLink', () => useStore.getState().importSpotify('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), 'Importing from Spotify… 40 of 200', 'canceled'],
  ] as const)('counts %s, and stops it with nothing made', async (_, command, start, counted, end) => {
    let fail: (why: string) => void = () => {}
    let count: Parameters<typeof api.onImportProgress>[0] = () => {}
    vi.spyOn(api, command).mockReturnValue(new Promise<never>((_, failed) => (fail = failed)))
    const stop = vi.spyOn(api, 'importLinkStop').mockImplementation(() => Promise.resolve(fail('canceled')))
    vi.spyOn(api, 'onImportProgress').mockImplementation((listener) => ((count = listener), Promise.resolve(() => {})))
    vi.spyOn(api, 'libraryChanges').mockRejectedValue('not read here')
    useStore.setState({ toasts: [], error: undefined })
    const ended = start()
    count(40, 200, 'Road')
    expect(useStore.getState().toasts.map((toast) => toast.text)).toEqual([counted])
    useStore.getState().toasts[0].action!.run()
    // A list's false: Add music gives the pasted titles back.
    expect(await ended).toBe(end)
    expect(stop).toHaveBeenCalledOnce()
    expect(useStore.getState().toasts.map((toast) => toast.text)).toEqual(['Import canceled'])
  })
})
