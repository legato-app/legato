import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore, type LinkEnd } from '../../app/store'
import { api, type HomeItem, type SearchHit, type SearchResults, type YtmSearch } from '../../shared/api'
import { waitFailed } from '../../shared/loadTimes'
import type { Kind } from './results'
import { again, answerRequest, cardsOf, foundNothing, lookIn, markAdded, openKind, readMore, setHideCovers, takeFocus, useSearchPage } from './searchPage'

vi.mock('../../shared/loadTimes', async (real) => ({ ...(await real<typeof import('../../shared/loadTimes')>()), waitFailed: vi.fn() }))

const settle = () => new Promise((done) => setTimeout(done))
const hit = (title: string): SearchHit => ({ title, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: title }, libraryId: null, from: ['youtube'] })
const answer = (title: string): SearchResults => ({ hits: [hit(title)], errors: [] })
const album = (id: string): HomeItem => ({ title: id, subtitle: 'Album', art: null, track: null, list: { type: 'browse', id: `MPRE${id}` }, channel: null, by: [] })
const albums = (ids: string[], next: string | null = null): YtmSearch => ({ top: null, sections: [{ scope: 'albums', items: ids.map(album) }], corrected: null, next })
const SPOTIFY_LIST = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'

const importSpotify = vi.fn(async (): Promise<LinkEnd> => 'came')
const importLink = vi.fn(async (): Promise<LinkEnd> => 'came')
const addLink = vi.fn(async (): Promise<number | undefined> => 7)
const start = useSearchPage.getState()
const searchFor = (q: string) => useStore.getState().searchFor(q)
/** The page put on screen: by a search from elsewhere, or by Back. */
const showPage = () => answerRequest(useStore.getState().search!, { arriving: true, remember: false })
/** A search made with the page already on screen. */
const searchAgain = (q: string) => {
  searchFor(q)
  answerRequest(useStore.getState().search!, { arriving: false, remember: false })
}

beforeEach(() => {
  useSearchPage.setState({ ...start, results: undefined, youtubeMusic: undefined, added: undefined, adding: undefined, failed: undefined }, true)
  useStore.setState({ search: null, error: undefined, importSpotify, importLink, addLink })
  vi.spyOn(api, 'ytmSearch').mockResolvedValue(albums([]))
  vi.spyOn(api, 'videoSongs').mockResolvedValue(null)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const mock of [importSpotify, importLink, addLink]) mock.mockClear()
})

describe('Back to the Search page', () => {
  it('shows the results, the chips and the view that were there, and asks nothing', async () => {
    const search = vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    await settle()
    lookIn('youtube')
    useSearchPage.setState({ kind: 'songs', hideCovers: true })
    const before = useSearchPage.getState()
    showPage()
    expect(search).toHaveBeenCalledTimes(1)
    expect(useSearchPage.getState()).toEqual(before)
    expect(before.results?.r.hits).toHaveLength(1)
  })

  it('shows the answer that came while another page was open', async () => {
    let land: (results: SearchResults) => void = () => {}
    vi.spyOn(api, 'searchCatalogs').mockReturnValue(new Promise((done) => (land = done)))
    searchFor('night')
    showPage()
    land(answer('night'))
    await settle()
    showPage()
    expect(useSearchPage.getState()).toMatchObject({ busy: false, results: { q: 'night' } })
  })

  it('imports or adds a pasted link once, and again only when the user asks again', async () => {
    const links = [
      [SPOTIFY_LIST, importSpotify],
      ['https://www.deezer.com/playlist/1234567', importLink],
      ['https://music.youtube.com/playlist?list=PLabcdefghijk', importLink],
      ['https://youtu.be/dQw4w9WgXcQ', addLink],
    ] as const
    for (const [link, action] of links) {
      action.mockClear()
      searchFor(link)
      showPage()
      showPage()
      await settle()
      expect(action, link).toHaveBeenCalledTimes(1)
      searchAgain(link)
      await settle()
      expect(action, link).toHaveBeenCalledTimes(2)
    }
  })

  it('knows a pasted link that brought nothing, whatever it led to, until it is asked again', async () => {
    const SONG = 'https://youtu.be/dQw4w9WgXcQ'
    const SPOTIFY_SONG = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
    importSpotify.mockResolvedValueOnce('lost')
    importLink.mockResolvedValueOnce('lost')
    addLink.mockResolvedValueOnce(undefined)
    vi.spyOn(api, 'spotifySong').mockRejectedValue('offline')
    for (const link of [SPOTIFY_LIST, 'https://www.deezer.com/playlist/1234567', `${SONG} `, SPOTIFY_SONG]) {
      searchFor(link)
      showPage()
      expect(useSearchPage.getState().failed, link).toBeUndefined()
      await settle()
      expect(useSearchPage.getState(), link).toMatchObject({ failed: useStore.getState().search!.q, adding: undefined, busy: false })
    }
    searchAgain(SONG)
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ failed: undefined, added: { q: SONG, id: 7 } })
  })

  it('asks again for the playlist the link was pasted in, and doesn’t learn a failed wait', async () => {
    useStore.setState({ view: { name: 'playlist', id: 3 }, scoped: true, go: (view) => useStore.setState({ view }) })
    addLink.mockResolvedValueOnce(undefined)
    searchFor('https://youtu.be/dQw4w9WgXcQ')
    showPage()
    await settle()
    expect(waitFailed).toHaveBeenLastCalledWith('link')
    again()
    expect(useStore.getState().search).toMatchObject({ into: 3 })
  })

  it('has the results of the search under a link when it comes back, and asks nothing', async () => {
    const search = vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    await settle()
    const typed = useStore.getState().search
    importSpotify.mockImplementationOnce(async () => (useStore.setState({ search: typed }), 'came'))
    searchAgain(SPOTIFY_LIST)
    await settle()
    showPage()
    expect(search).toHaveBeenCalledTimes(1)
    expect(useSearchPage.getState()).toMatchObject({ results: { q: 'night' }, adding: undefined })
  })

  it('tells a canceled import from a link that brought nothing', async () => {
    importLink.mockResolvedValueOnce('canceled').mockResolvedValueOnce('lost')
    const DEEZER = 'https://www.deezer.com/playlist/1234567'
    searchFor(DEEZER)
    showPage()
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ failed: DEEZER, canceled: true })
    searchAgain(DEEZER)
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ failed: DEEZER, canceled: false })
  })

  it('waits for the last ask of a link pasted twice, whatever the first one brought', async () => {
    let end: (end: LinkEnd) => void = () => {}
    importSpotify.mockResolvedValueOnce('lost').mockImplementationOnce(() => new Promise((ended) => (end = ended)))
    searchFor(SPOTIFY_LIST)
    showPage()
    searchAgain(SPOTIFY_LIST)
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ adding: SPOTIFY_LIST, failed: undefined })
    end('came')
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ adding: undefined, failed: undefined })
  })

  it('looks everywhere again for a new search from another page, keeps the place for one made on the page', () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    lookIn('library')
    searchAgain('river')
    expect(useSearchPage.getState().scope).toBe('library')
    searchFor('glass')
    showPage()
    expect(useSearchPage.getState().scope).toBe('everywhere')
  })

  it('keeps covers and karaoke hidden or shown as they were left', async () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('localStorage', { setItem: (key: string, value: string) => void kept.set(key, value), getItem: (key: string) => kept.get(key) ?? null })
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    expect(useSearchPage.getState().hideCovers).toBe(false)
    setHideCovers(true)
    searchFor('night')
    showPage()
    expect(useSearchPage.getState().hideCovers).toBe(true)
    // The app started again.
    vi.resetModules()
    expect((await import('./searchPage')).useSearchPage.getState().hideCovers).toBe(true)
    vi.unstubAllGlobals()
  })
})

it('the top result takes the focus once a search, never on Back', () => {
  vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
  searchFor('night')
  showPage()
  expect([takeFocus(), takeFocus()]).toEqual([expect.any(Number), undefined])
  showPage()
  expect(takeFocus()).toBeUndefined()
  searchAgain('night')
  expect(takeFocus()).toEqual(expect.any(Number))
})

describe('the catalogs', () => {
  it('never show a slow answer over the search made since', async () => {
    const lands: Record<string, (r: SearchResults) => void> = {}
    vi.spyOn(api, 'searchCatalogs').mockImplementation((q) => new Promise((done) => (lands[q] = done)))
    searchFor('night')
    showPage()
    searchAgain('river')
    lands.river(answer('river'))
    await settle()
    lands.night(answer('night'))
    await settle()
    expect(useSearchPage.getState()).toMatchObject({ busy: false, results: { q: 'river' } })
  })

  it('are asked once when Your library is left, not while their answer is on its way', async () => {
    const search = vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    lookIn('library')
    lookIn('all')
    await settle()
    expect(search).toHaveBeenCalledTimes(1)
    lookIn('library')
    searchAgain('river')
    expect(search).toHaveBeenCalledTimes(1)
    lookIn('youtube')
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('say a refusal, and are asked again by the next search only', async () => {
    const search = vi.spyOn(api, 'searchCatalogs').mockRejectedValue('offline')
    searchFor('night')
    showPage()
    await settle()
    expect(useStore.getState().error).toBe('offline')
    showPage()
    expect(search).toHaveBeenCalledTimes(1)
    searchAgain('night')
    expect(search).toHaveBeenCalledTimes(2)
  })
})

describe('YouTube Music’s own results', () => {
  const kinds = () => vi.mocked(api.ytmSearch).mock.calls.map(([, scope, next]) => [scope, next])
  const shownAlbums = () => useSearchPage.getState().youtubeMusic?.lists.albums?.items.map((item) => item.title)

  it('cost one request a search, none on Back, for the library alone, or while a song’s version is picked', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('artist:Nobody night')
    showPage()
    await settle()
    showPage()
    expect(vi.mocked(api.ytmSearch).mock.calls).toEqual([['night', 'all']])
    lookIn('library')
    searchAgain('river')
    useStore.getState().searchFor('river', undefined, { id: 1, title: 'River', artist: 'Artist' })
    showPage()
    await settle()
    expect(api.ytmSearch).toHaveBeenCalledTimes(1)
    expect(useSearchPage.getState().youtubeMusic).toMatchObject({ q: 'river', busy: false })
  })

  it('failing leave the catalogs’ results, are said and not asked again by themselves', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    vi.mocked(api.ytmSearch).mockRejectedValue('YouTube Music search → 429 Too Many Requests Sorry')
    searchFor('night')
    showPage()
    await settle()
    lookIn('ytmusic')
    lookIn('all')
    expect(api.ytmSearch).toHaveBeenCalledTimes(1)
    expect(useStore.getState().error).toBeUndefined()
    const { results, youtubeMusic } = useSearchPage.getState()
    expect(results?.r.hits).toHaveLength(1)
    expect(youtubeMusic).toMatchObject({ busy: false, error: expect.stringContaining('Too many requests') })
  })

  it('never land on the search made since', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('x'))
    const lands: Record<string, (found: YtmSearch) => void> = {}
    vi.mocked(api.ytmSearch).mockImplementation((q) => new Promise((done) => (lands[q] = done)))
    searchFor('night')
    showPage()
    searchAgain('river')
    lands.night(albums(['late']))
    await settle()
    expect(useSearchPage.getState().youtubeMusic).toEqual({ q: 'river', busy: true, lists: {} })
    lands.river(albums(['Tide']))
    await settle()
    expect(useSearchPage.getState().youtubeMusic).toMatchObject({ busy: false, mixed: albums(['Tide']) })
  })

  it('open one kind with one request, then one a page, each result once, until the end', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    await settle()
    vi.mocked(api.ytmSearch).mockClear()
    vi.mocked(api.ytmSearch).mockResolvedValueOnce(albums(['a', 'b'], 'p2')).mockResolvedValueOnce(albums(['b', 'c'], 'p3')).mockResolvedValueOnce(albums(['a', 'c'], 'p4'))
    openKind('albums')
    // Scrolled while the page is on its way.
    void readMore('albums')
    await settle()
    openKind('all')
    openKind('albums')
    lookIn('ytmusic')
    await settle()
    expect(kinds()).toEqual([['albums', undefined]])
    await readMore('albums')
    expect(shownAlbums()).toEqual(['a', 'b', 'c'])
    // Nothing new in a page: the list ends there.
    await readMore('albums')
    await readMore('albums')
    expect(kinds()).toEqual([['albums', undefined], ['albums', 'p2'], ['albums', 'p3']])
    expect(shownAlbums()).toEqual(['a', 'b', 'c'])
  })

  it('show the pages of the kind opened there only: the row above Show all stays a few cards', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    vi.mocked(api.ytmSearch).mockResolvedValueOnce(albums(['a', 'b'])).mockResolvedValueOnce(albums(['b', 'c', 'd']))
    searchFor('night')
    showPage()
    await settle()
    openKind('albums')
    await settle()
    const titles = (shown: Kind) => cardsOf(useSearchPage.getState().youtubeMusic, 'albums', shown).map((item) => item.title)
    expect(titles('albums')).toEqual(['a', 'b', 'c', 'd'])
    expect(titles('all')).toEqual(['a', 'b'])
  })

  it('refused midway wait for a press, the pages read kept', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    await settle()
    vi.mocked(api.ytmSearch).mockResolvedValueOnce(albums(['a'], 'p2')).mockRejectedValueOnce('refused').mockResolvedValueOnce(albums(['b']))
    openKind('albums')
    await settle()
    await readMore('albums')
    vi.mocked(api.ytmSearch).mockClear()
    await readMore('albums')
    openKind('albums')
    expect(api.ytmSearch).not.toHaveBeenCalled()
    expect(useSearchPage.getState().youtubeMusic?.lists.albums).toMatchObject({ error: 'refused', items: [{ title: 'a' }] })
    await readMore('albums', true)
    expect(kinds()).toEqual([['albums', 'p2']])
    expect(shownAlbums()).toEqual(['a', 'b'])
  })

  it('are not asked for a kind under another catalog’s chip, then once back under theirs', async () => {
    vi.spyOn(api, 'searchCatalogs').mockResolvedValue(answer('night'))
    searchFor('night')
    showPage()
    await settle()
    vi.mocked(api.ytmSearch).mockClear()
    lookIn('youtube')
    openKind('videos')
    expect(api.ytmSearch).not.toHaveBeenCalled()
    lookIn('all')
    expect(kinds()).toEqual([['videos', undefined]])
  })
})

it('Back to a result deleted from the library since offers to add it again, the others stay in it', async () => {
  vi.spyOn(api, 'searchCatalogs').mockResolvedValue({ hits: [{ ...hit('kept'), libraryId: 1 }, { ...hit('deleted'), libraryId: 2 }], errors: [] })
  searchFor('night')
  showPage()
  await settle()
  useSearchPage.setState({ found: { ...hit('deleted'), libraryId: 2 } })
  useStore.setState({ tracks: [{ ...hit('kept'), id: 1, added: 0, addedAt: null }] })
  showPage()
  const { results, found } = useSearchPage.getState()
  expect(results?.r.hits.map((h) => h.libraryId)).toEqual([1, null])
  expect(found?.libraryId).toBeNull()
})

it('a new search takes the last one\'s error away', async () => {
  vi.spyOn(api, 'searchCatalogs').mockRejectedValueOnce('offline').mockResolvedValue(answer('night'))
  searchFor('night')
  showPage()
  await settle()
  searchAgain('night')
  await settle()
  expect(useStore.getState().error).toBeUndefined()
})

it('says "No results" for words that were answered, not for a link nor a search that failed', () => {
  const none: SearchResults = { hits: [], errors: [] }
  expect(foundNothing('night', 'everywhere', none)).toBe(true)
  expect(foundNothing('night', 'everywhere', undefined)).toBe(false)
  expect(foundNothing(SPOTIFY_LIST, 'everywhere', undefined)).toBe(false)
  expect(foundNothing(SPOTIFY_LIST, 'library', undefined)).toBe(false)
  // Your library alone answers these: the catalogs were not asked.
  expect(foundNothing('night', 'library', undefined)).toBe(true)
  expect(foundNothing('artist:Nobody', 'everywhere', undefined)).toBe(true)
})

it('a result added to the library says so in its row alone', () => {
  const [one, two] = [hit('one'), hit('two')]
  useSearchPage.setState({ results: { q: 'x', r: { hits: [one, two], errors: [] } } })
  markAdded(one, 5)
  expect(useSearchPage.getState().results?.r.hits.map((h) => h.libraryId)).toEqual([5, null])
})
