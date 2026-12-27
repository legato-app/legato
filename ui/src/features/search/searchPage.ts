import { create } from 'zustand'
import { notifyError } from '../../app/notifyError'
import { useStore, type LinkEnd } from '../../app/store'
import { api, type HomeItem, type LyricHit, type Origin, type SearchHit, type SearchResults, type Track, type YtmSearch } from '../../shared/api'
import { inPlainWords } from '../../shared/diag'
import { region } from '../../shared/format'
import { waitFailed } from '../../shared/loadTimes'
import { readStored, writeStored } from '../../shared/stored'
import { bringVideo } from '../add/videoSongs'
import { dropOn, editable } from '../library/playlistDrop'
import { isTextQuery, linkKind, songLink } from '../welcome/firstRun'
import { parseCriteria } from './criteria'
import { addRecent } from './recent'
import type { Found, Top } from './rank'
import { once, type Kind, type LibraryMatches, type Scope } from './results'
import { lookUpSong } from './spotifySong'

type SearchRequest = NonNullable<ReturnType<typeof useStore.getState>['search']>

/** Where the page looks: everything, your library alone, or one catalog. */
export type From = 'all' | 'library' | Origin

/** One kind of YouTube Music's results, read page by page. */
interface KindList {
  items: HomeItem[]
  /** The next page; null: that was all of it; none yet: the first page is still to come. */
  next?: string | null
  busy: boolean
  error?: string
}

/** What YouTube Music has for a text beside the catalogs' songs: a few of every kind, then the kinds opened. */
interface YouTubeMusicFound {
  q: string
  busy: boolean
  mixed?: YtmSearch
  error?: string
  lists: Partial<Record<Exclude<Kind, 'all'>, KindList>>
}

/** The order decided once the answers were in: kept, whatever comes after, so that nothing shown moves. */
export interface Decision {
  /** The request, and where it looks. */
  key: string
  top?: Top
  songs: Found[]
  /** Your library's cards then. */
  mine: LibraryMatches
  /** YouTube Music's own answer was still on its way. */
  late: boolean
  /** The top result was already shown as a row while waiting: the row stays. */
  repeated: boolean
}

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
  youtubeMusic?: YouTubeMusicFound
  /** One song shown apart: Music Detector's, or the one a pasted Spotify link led to. */
  found: SearchHit | null
  /** The song a pasted link brought: the one result for that text. */
  added?: { q: string; id: number }
  /** The link still being added or imported: "No results" would be early. */
  adding?: string
  /** The link that brought nothing: the page says so. */
  failed?: string
  /** Because its import was canceled. */
  canceled?: boolean
  decision?: Decision
  /** The lines of your lyrics that hold the text: kept with the rest, so that Back finds the page whole. */
  lyrics?: { q: string; hits: LyricHit[] }
  /** When a new search was sent (`performance.now()`), until its top result has taken the focus. */
  toFocus?: number
}

/** Covers and karaoke hidden: this device's choice, kept. */
const COVERS = 'searchHideCovers'

export const useSearchPage = create<SearchPage>(() => ({ answered: 0, scope: 'everywhere', kind: 'all', only: null, hideCovers: readStored(COVERS, false, (value) => typeof value === 'boolean'), busy: false, found: null }))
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
  if (!words) return
  void ask(() => api.searchCatalogs(words, region()), (r) => show({ results: { q, r } }))
  void searchYouTubeMusic(q, words)
}

/** Changes what YouTube Music found for `q`, unless another text was searched since. */
const keepFound = (q: string, change: (found: YouTubeMusicFound) => Partial<YouTubeMusicFound>) =>
  show(({ youtubeMusic: found }) => (found?.q === q ? { youtubeMusic: { ...found, ...change(found) } } : {}))

/** Every kind at once, one request. A failure is said at the page's foot: the catalogs' results stand without it. */
async function searchYouTubeMusic(q: string, words: string) {
  // The version of one song is looked for: artists, albums and playlists are no answer.
  const busy = !useStore.getState().search?.pick
  show(({ youtubeMusic: last }) => ({ youtubeMusic: last?.q === q ? { ...last, busy, error: undefined } : { q, busy, lists: {} } }))
  if (!busy) return
  try {
    const mixed = await api.ytmSearch(words, 'all')
    keepFound(q, () => ({ mixed, busy: false }))
  } catch (error) {
    waitFailed('search')
    keepFound(q, () => ({ error: inPlainWords(error), busy: false }))
  }
}

/** The cards of one kind: a few, and once it is the one `shown`, every page read. */
export const cardsOf = (found: YouTubeMusicFound | undefined, kind: 'artists' | 'albums' | 'playlists', shown: Kind) =>
  once([...(found?.mixed?.sections.find((section) => section.scope === kind)?.items ?? []), ...(shown === kind ? (found?.lists[kind]?.items ?? []) : [])])

/** Whether what is looked in holds YouTube Music's own results. */
export const inYouTubeMusic = ({ scope, only }: Pick<SearchPage, 'scope' | 'only'>) => scope === 'everywhere' && (!only || only === 'ytmusic')

/** The next page of a kind, one request: when it opens, at the end of a scroll, or pressed for (`again`: after a failure too). */
export async function readMore(kind: Kind, again = false) {
  const found = page().youtubeMusic
  if (kind === 'all' || !found || found.q !== useStore.getState().search?.q || !inYouTubeMusic(page())) return
  const list = found.lists[kind] ?? { items: [], busy: false }
  if (list.busy || list.next === null || (list.error && !again)) return
  const { q } = found
  const keep = (part: Partial<KindList>) => keepFound(q, ({ lists }) => ({ lists: { ...lists, [kind]: { ...list, ...part } } }))
  keep({ busy: true, error: undefined })
  try {
    const { sections, next } = await api.ytmSearch(parseCriteria(q).words, kind, list.next)
    const items = once([...list.items, ...sections.flatMap((section) => section.items)])
    // A page of repeats ends the list: the next ones would be asked for nothing.
    keep({ items, next: items.length > list.items.length ? next : null, busy: false, error: undefined })
  } catch (error) {
    waitFailed('ytm')
    keep({ busy: false, error: inPlainWords(error) })
  }
}

/** Shows one kind alone, or all of them; a kind's first page is asked once per text. */
export function openKind(kind: Kind) {
  show({ kind })
  if (kind !== 'all' && !page().youtubeMusic?.lists[kind]) void readMore(kind)
}

const libraryIdOf = (same: (ids: Track['ids'], isrc: string | null) => unknown) => useStore.getState().tracks.find((t) => same(t.ids, t.isrc))?.id ?? null

/** A Spotify song's link: shown, added only on a click, unlike the other song links. */
function lookUp(q: string) {
  show({ scope: 'everywhere' })
  void ask(
    () =>
      lookUpSong(q.trim()).catch((error) => {
        waitFailed('link')
        show({ failed: q })
        throw error
      }),
    (song) => show({ found: { ...song, libraryId: libraryIdOf((ids) => ids.youtube === song.ids.youtube || ids.spotify === song.ids.spotify), from: [] } }),
  )
}

/** Runs what a pasted link asks for; the page waits, then says when nothing came. Asked again meanwhile, it waits for the last one. */
async function bring(link: string, job: Promise<LinkEnd>) {
  const request = page().answered
  show({ adding: link })
  const end = await job
  if (end !== 'came') waitFailed('link')
  if (page().answered !== request) return
  show({ adding: undefined, failed: end === 'came' ? undefined : link, canceled: end === 'canceled' })
  // The search the link was pasted over is back (store's showImported), its results still here: answered already.
  const { search } = useStore.getState()
  if (search && search.n !== request && !search.found && [page().results?.q, page().added?.q].includes(search.q)) show({ answered: search.n })
}

/** A long video of songs: the songs picked, in a playlist of their own. */
const addSong = (link: string, into?: number) => bringVideo(link.trim(), () => addOneSong(link, into))

async function addOneSong(link: string, into?: number): Promise<LinkEnd> {
  const id = await useStore.getState().addLink(link.trim())
  if (id === undefined) return 'lost'
  show({ added: { q: link, id } })
  // Pasted while the bar searched a playlist the user can edit: into it too.
  const playlist = useStore.getState().playlists.find((p) => p.id === into)
  if (playlist && editable(playlist)) dropOn(playlist, [id])
  return 'came'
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
 * `arriving`: from another page, so it looks everywhere again; a search made on the page keeps where it looks.
 */
export function answerRequest({ n, q, found, into }: SearchRequest, { arriving, remember }: { arriving: boolean; remember: boolean }) {
  if (n === page().answered) return forgetDeleted()
  latest++
  show({
    answered: n,
    toFocus: performance.now(),
    kind: 'all',
    only: null,
    busy: false,
    adding: undefined,
    failed: undefined,
    canceled: false,
    found: found ? { ...found, libraryId: libraryIdOf((ids, isrc) => (found.isrc && isrc === found.isrc) || (found.ids.apple && ids.apple === found.ids.apple)), musicness: 'music', from: [] } : null,
    ...(arriving && { scope: 'everywhere' }),
  })
  const link = linkKind(q)
  if (link === 'spotify') return void bring(q, useStore.getState().importSpotify(q.trim()))
  if (link === 'deezer' || link === 'apple' || link === 'youtubeList') return void bring(q, useStore.getState().importLink(q.trim(), link))
  if (link === 'spotifySong') return lookUp(q)
  // A song's link from any service but Spotify is added, like pasted anywhere (the phone has no Ctrl+V outside a field).
  if (songLink(q)) return void bring(q, addSong(q, into))
  // A song named by the Music Detector isn't something you typed.
  if (remember && !found) addRecent(q)
  if (page().scope === 'everywhere') searchCatalogs(q)
}

/** The request on the page, asked once more, for the same playlist (`into`). */
export function again() {
  const { q, found, pick, into } = useStore.getState().search!
  useStore.getState().searchFor(q, found, pick, into)
}

export function setHideCovers(hideCovers: boolean) {
  writeStored(COVERS, hideCovers)
  show({ hideCovers })
}

/** A place picked. Back to the catalogs after Your library: they are asked for this text, once. */
export function lookIn(from: From) {
  const { scope, busy, results } = page()
  show({ scope: from === 'library' ? 'library' : 'everywhere', only: from === 'all' || from === 'library' ? null : from })
  const q = useStore.getState().search?.q
  if (scope === 'library' && from !== 'library' && !busy && q && results?.q !== q && isTextQuery(q)) searchCatalogs(q)
  openKind(page().kind)
}

/** A catalog's result now in the library: its row says so. */
export const markAdded = (hit: SearchHit, libraryId: number) =>
  show(({ results }) => ({ results: results && { ...results, r: { ...results.r, hits: results.r.hits.map((h) => (h === hit ? { ...h, libraryId } : h)) } } }))

export const keepDecision = (decision: Decision) => show({ decision })

/** For the top result about to take the focus, once a search and never on Back: how long after the search it came, ms. */
export function takeFocus(): number | undefined {
  const { toFocus } = page()
  if (toFocus === undefined) return
  show({ toFocus: undefined })
  return performance.now() - toFocus
}

/** The catalog track of a hit (no UI fields). */
export const trackOf = ({ title, artist, album, durationMs, isrc, ids, art }: SearchHit): Track => ({ title, artist, album, durationMs, isrc, ids, art })

/** Adds a catalog's result to the library; `added` says it where it is shown. */
export async function addHit(hit: SearchHit, added = (libraryId: number) => markAdded(hit, libraryId)) {
  try {
    added(await api.addTrack(trackOf(hit)))
    await useStore.getState().refreshChanged()
  } catch (error) {
    notifyError(error)
  }
}

/** The song shown apart, now in the library. */
export const markFoundAdded = (libraryId: number) => show(({ found }) => ({ found: found && { ...found, libraryId } }))
