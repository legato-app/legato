import { create } from 'zustand'
import { useStore } from '../../app/store'
import { api, type Origin, type SearchHit, type SearchResults, type Track } from '../../shared/api'
import { region } from '../../shared/format'
import { waitFailed } from '../../shared/loadTimes'
import { dropOn, editable } from '../library/playlistDrop'
import { isTextQuery, linkKind, songLink } from '../welcome/firstRun'
import { parseCriteria } from './criteria'
import { addRecent } from './recent'
import type { Kind, Scope } from './results'
import { lookUpSong } from './spotifySong'

type SearchRequest = NonNullable<ReturnType<typeof useStore.getState>['search']>

/** Search page chips (mockup): everything, your library alone, or one catalog. */
export type From = 'all' | 'library' | Origin

/** What the Search page shows, kept while another page is open: Back shows it again and asks nothing. */
interface SearchPage {
  /** The last request answered (the store's `search.n`). */
  answered: number
  scope: Scope
  kind: Kind
  only: Origin | null
  hideCovers: boolean
  /** The catalogs' answer, and the text it answers. */
  results?: { q: string; r: SearchResults }
  busy: boolean
  /** One song shown apart: Music Detector's, or the one a pasted Spotify link led to. */
  found: SearchHit | null
  /** The song a pasted link brought: the one result for that text. */
  added?: { q: string; id: number }
  /** The link still being added: "No results" would be early. */
  adding?: string
}

export const useSearchPage = create<SearchPage>(() => ({ answered: 0, scope: 'everywhere', kind: 'all', only: null, hideCovers: true, busy: false, found: null }))
const page = useSearchPage.getState
const show = useSearchPage.setState

// Latest ask only: a slow answer to the previous one must not land.
let latest = 0

/** One ask to the network, shown while it is the latest one. */
async function ask<Answer>(question: () => Promise<Answer>, land: (answer: Answer) => void) {
  const mine = ++latest
  show({ busy: true })
  // The last search's failure.
  useStore.setState({ error: undefined })
  try {
    const answer = await question()
    if (mine === latest) land(answer)
  } catch (error) {
    waitFailed('search')
    if (mine === latest) useStore.setState({ error: String(error) })
  } finally {
    if (mine === latest) show({ busy: false })
  }
}

function searchCatalogs(q: string) {
  // Criteria (`in:`, `artist:`…) are for the library alone: the catalogs get the words left, none, no search.
  const words = parseCriteria(q).words
  if (words) void ask(() => api.searchCatalogs(words, region()), (r) => show({ results: { q, r } }))
}

const libraryIdOf = (same: (ids: Track['ids'], isrc: string | null) => unknown) => useStore.getState().tracks.find((t) => same(t.ids, t.isrc))?.id ?? null

/** A Spotify song's link: shown, added only on a click, unlike the other song links. */
function lookUp(link: string) {
  show({ scope: 'everywhere' })
  void ask(
    () => lookUpSong(link),
    (song) => show({ found: { ...song, libraryId: libraryIdOf((ids) => ids.youtube === song.ids.youtube || ids.spotify === song.ids.spotify), from: [] } }),
  )
}

async function addSong(link: string, into?: number) {
  show({ adding: link })
  const id = await useStore.getState().addLink(link.trim())
  if (page().adding === link) show({ adding: undefined })
  if (id === undefined) return
  show({ added: { q: link, id } })
  // Pasted while the bar searched a playlist the user can edit: into it too.
  const playlist = useStore.getState().playlists.find((p) => p.id === into)
  if (playlist && editable(playlist)) dropOn(playlist, [id])
}

/** Results kept while another page was open: a song deleted from the library there can be added again. */
function forgetDeleted() {
  const inLibrary = new Set(useStore.getState().tracks.map((t) => t.id))
  const checked = (hit: SearchHit) => (hit.libraryId && !inLibrary.has(hit.libraryId) ? { ...hit, libraryId: null } : hit)
  show(({ results, found }) => ({ results: results && { ...results, r: { ...results.r, hits: results.r.hits.map(checked) } }, found: found && checked(found) }))
}

/** With nothing to show: whether that is an answer. A pasted link is no search, and catalogs that failed said nothing. */
export const foundNothing = (q: string, scope: Scope, results: SearchResults | undefined) => isTextQuery(q) && (scope === 'library' || !!results || !parseCriteria(q).words)

/**
 * Answers a request of the top bar, once: the page shown again for the same one (Back) runs nothing, a pasted link least of all.
 * `arriving`: from another page, so the chips start over; a search made on the page keeps where it looks.
 */
export function answerRequest({ n, q, found, into }: SearchRequest, { arriving, remember }: { arriving: boolean; remember: boolean }) {
  if (n === page().answered) return forgetDeleted()
  latest++
  show({
    answered: n,
    kind: 'all',
    only: null,
    busy: false,
    found: found ? { ...found, libraryId: libraryIdOf((ids, isrc) => (found.isrc && isrc === found.isrc) || (found.ids.apple && ids.apple === found.ids.apple)), musicness: 'music', from: [] } : null,
    ...(arriving && { scope: 'everywhere', hideCovers: true }),
  })
  const link = linkKind(q)
  if (link === 'spotify') return void useStore.getState().importSpotify(q.trim())
  if (link === 'deezer' || link === 'apple' || link === 'youtubeList') return void useStore.getState().importLink(q.trim(), link)
  if (link === 'spotifySong') return lookUp(q.trim())
  // A song's link from any service but Spotify is added, like pasted anywhere (the phone has no Ctrl+V outside a field).
  if (songLink(q)) return void addSong(q, into)
  // A song named by the Music Detector isn't something you typed.
  if (remember && !found) addRecent(q)
  if (page().scope === 'everywhere') searchCatalogs(q)
}

/** A chip picked. Back to the catalogs after Your library: they are asked for this text, once. */
export function lookIn(from: From) {
  const { scope, busy, results } = page()
  show({ scope: from === 'library' ? 'library' : 'everywhere', only: from === 'all' || from === 'library' ? null : from })
  const q = useStore.getState().search?.q
  if (scope === 'library' && from !== 'library' && !busy && q && results?.q !== q && isTextQuery(q)) searchCatalogs(q)
}

/** A catalog's result now in the library: its row says so. */
export const markAdded = (hit: SearchHit, libraryId: number) =>
  show(({ results }) => ({ results: results && { ...results, r: { ...results.r, hits: results.r.hits.map((h) => (h === hit ? { ...h, libraryId } : h)) } } }))

/** The song shown apart, now in the library. */
export const markFoundAdded = (libraryId: number) => show(({ found }) => ({ found: found && { ...found, libraryId } }))
