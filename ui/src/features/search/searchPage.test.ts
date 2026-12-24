import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type SearchHit, type SearchResults } from '../../shared/api'
import { answerRequest, foundNothing, lookIn, markAdded, useSearchPage } from './searchPage'

const settle = () => new Promise((done) => setTimeout(done))
const hit = (title: string): SearchHit => ({ title, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: title }, libraryId: null, from: ['youtube'] })
const answer = (title: string): SearchResults => ({ hits: [hit(title)], errors: [] })
const SPOTIFY_LIST = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'

const importSpotify = vi.fn(async () => {})
const importLink = vi.fn(async () => {})
const addLink = vi.fn(async () => 7)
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
  useSearchPage.setState({ ...start, results: undefined, added: undefined, adding: undefined }, true)
  useStore.setState({ search: null, error: undefined, importSpotify, importLink, addLink })
})
afterEach(() => {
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
    useSearchPage.setState({ kind: 'songs', hideCovers: false })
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
      expect(action, link).toHaveBeenCalledTimes(2)
    }
  })

  it('starts the chips over for a new search from another page, keeps them for one made on the page', () => {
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
