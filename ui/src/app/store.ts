import { create } from 'zustand'
import { api, type LibraryPlaylist, type LibraryTrack, type ListRef, type PlaylistEdit, type Service, type SourceStatus, type SpotifyProgress, type SpotifyLibraryImport, type SyncReport, type Track, type YtmLibraryPart, type YtmMore } from '../shared/api'
import type { Filter, GroupSize, GroupSort, PlayStats, Sort } from '../features/library/filter'
import { inPlainWords } from '../shared/diag'
import { formatCount, starsText } from '../shared/format'
import { addsSong, isListLink, linkKind } from '../features/welcome/firstRun'
import { waitFailed } from '../shared/loadTimes'
import { tr, trn } from '../shared/i18n/i18n'
import { noteList } from '../features/home/recentLists'
import type { OfferedVideo } from '../features/add/videoSongs'
import { advance, BEAT, leftUnsearched, newRun, notRead, summary, type ImportKind, type ImportRun } from '../features/add/importRun'
import { patchLibrary } from './libraryPatch'
import { followMergedSongs } from '../features/player/mergedSongs'
import type { RecapSpan } from '../features/stats/recap'
import { pushView, withoutLastSearch } from './navHistory'
import { rememberScroll, restoreScroll } from './scrollMemory'
import { fold, oneLiked, ownLiked, shownIds, youtubeLiked, type Lists } from '../features/library/likedMusic'

/** Rust's words for a list link that leads to one song (deezer.rs SINGLE). */
const SINGLE_SONG = 'That link is a single song'

export type SettingsSection = 'general' | 'playback' | 'appearance' | 'player' | 'features' | 'devices' | 'library' | 'sources' | 'sync' | 'privacy' | 'shortcuts' | 'about'

export type View =
  | { name: 'home' }
  | { name: 'add' }
  | { name: 'search' }
  | { name: 'addons' }
  | { name: 'mixes' }
  | { name: 'radio' }
  | { name: 'podcasts' }
  | { name: 'tv' }
  | { name: 'books' }
  /** recap = its story opens at once (Home's card). */
  | { name: 'stats'; recap?: RecapSpan }
  /** youtube = the account's, on YouTube Music. */
  | { name: 'history'; youtube?: boolean }
  | { name: 'smart'; id: string }
  | { name: 'notFound' }
  | { name: 'health' }
  | { name: 'mix'; id: string }
  | { name: 'songs' }
  | { name: 'albums' }
  | { name: 'album'; album: string; artist: string }
  | { name: 'artists' }
  /** channel = their YouTube Music page (`UC…`), when the way here knew it: no search by name. */
  | { name: 'artist'; artist: string; channel?: string }
  /** An album or a playlist of YouTube Music, not in the library; title and art = its card's, shown while it loads. */
  | { name: 'ytmList'; list: ListRef; title: string; art?: string }
  /** The page behind a shelf's "Show all", or a mood. */
  | { name: 'ytmMore'; title: string; more: YtmMore }
  | { name: 'explore' }
  /** What the account saved on YouTube Music; `part` it opens on: albums by default. */
  | { name: 'ytmLibrary'; part?: YtmLibraryPart }
  | { name: 'playlist'; id: number }
  /** focus = setting label to scroll to and highlight (settings search). */
  | { name: 'settings'; section: SettingsSection; focus?: string }

/** Short message in the corner. kind picks the icon; action = one button (Undo, Open…). */
export interface Toast {
  id: number
  text: string
  kind: 'ok' | 'removed' | 'info' | 'error'
  action?: { label: string; run: () => void }
  /** A job still running: with a button, newer toasts never push it out (it may be the only way to stop it). */
  sticky?: boolean
  /** A theme's CSS can't hide it (`data-brand`): the way back from a theme just applied. */
  guarded?: boolean
}

/** Albums / Artists page: source filter, size, sort. */
export interface GroupView {
  filter: Filter
  size: GroupSize
  sort: GroupSort
}

export interface ToastOptions {
  kind?: Toast['kind']
  action?: Toast['action']
  /** Stays until dismissed: a job still running. */
  sticky?: boolean
  /** Out of a theme's reach, and up for 15 s. */
  guarded?: boolean
  /** Says it again in the toast with this id instead of adding one; gone by now: nothing. Sticky: its button stays; not
   *  any more: the job ended, the toast is an ordinary one from here. */
  id?: number
}

const MAX_TOASTS = 3
let toastId = 0

/** The running jobs' toasts with a button and the latest others (one at least) up to MAX_TOASTS. */
function roomFor(toasts: Toast[]): Toast[] {
  const passing = toasts.filter((t) => !t.sticky || !t.action)
  const latest = passing.slice(-Math.max(1, MAX_TOASTS - (toasts.length - passing.length)))
  return toasts.filter((t) => !passing.includes(t) || latest.includes(t))
}

/** How the import of a pasted link ended: `lost`, it brought nothing (failed, no song found), why is said already. */
export type LinkEnd = 'came' | 'lost' | 'canceled'

/** What a list's link was pasted over: the last search that was none, and whether a Search page was opened for the link (`page`). */
interface UnderLink {
  search: State['search']
  page: boolean
}

interface State {
  view: View
  /** Back / forward stacks for title bar arrows. */
  back: View[]
  fwd: View[]
  status: Record<Service, SourceStatus>
  tracks: LibraryTrack[]
  /** The whole library was read at least once: before that, `tracks` is empty because nothing is known. */
  libraryRead: boolean
  /** Playlists and orders as Rust sent them; `playlists` and `orders` are what pages show (one Liked Music). */
  raw: Lists
  playlists: LibraryPlaylist[]
  playlistTracks: LibraryTrack[]
  /** The page's playlist just changed and its rows aren't in yet. */
  playlistReading: boolean
  /** Top bar text. Library pages filter by it while scoped (see pageQuery). */
  query: string
  /** Top bar's "In Songs" token: on, a library page filters as you type; off (Backspace), the bar searches everywhere. */
  scoped: boolean
  setScoped: (scoped: boolean) => void
  /** Last "search everywhere" (top bar Enter): the Search page runs it. n changes on each ask, same text too. found = a
   *  song the Music Detector named, shown above the results. */
  /** `pick`: a song not found whose version the user picks among the results (Songs not found › Find this song). */
  /** `into`: the playlist the search bar was scoped to when asked (a song's link pasted there goes into it too). */
  /** `under`: only for a list's link, whose page goes away once the list is in. */
  search: { q: string; n: number; found?: Track; pick?: VersionPick; into?: number; under?: UnderLink } | null
  searchFor: (q: string, found?: Track, pick?: VersionPick, into?: number) => void
  /** Set by "Identify a song" (mic menu) until the Music Detector on the Add music page, open or not yet, starts listening. */
  identify: boolean
  identifySong: () => void
  filter: Filter
  sort: Sort
  /** Playlist pages: own sort, manual by default. */
  playlistSort: Sort
  albumView: GroupView
  artistView: GroupView
  setGroupView: (page: 'albumView' | 'artistView', patch: Partial<GroupView>) => void
  /** Random sort order; new pick = new seed. */
  seed: number
  stats: PlayStats
  /** Your rating of a song in half stars (0 takes it off): shown at once, saved behind. `say`: a toast tells it. */
  rate: (trackId: number, stars: number, say?: boolean) => Promise<void>
  busy: boolean
  error?: string
  /** Newest last, auto-cleared. */
  toasts: Toast[]
  /** `auto`: run by the 15-minute timer (features/sources/autosync.ts), not by hand. */
  lastSync?: { at: number; report: SyncReport; auto?: boolean }
  /** Playlist id → its track ids in order (covers). */
  orders: Record<number, number[]>
  /** Share code waiting for the import dialog. */
  incoming?: string
  /** A pasted video that is a list of songs, waiting for the user's choice (features/add/VideoSongsDialog). */
  videoSongs?: OfferedVideo
  /** Playlist whose share panel is open. */
  sharing: number | null
  go: (view: View) => void
  goBack: () => void
  goForward: () => void
  setQuery: (query: string) => void
  setFilter: (filter: Filter) => void
  setSort: (sort: Sort) => void
  setPlaylistSort: (sort: Sort) => void
  dismissError: () => void
  /** Everything read again: sign-in states, library, play counts. Startup, syncs, imports, sign-ins. */
  refresh: () => Promise<void>
  /** After an edit (like, add, playlist edit, removal, merge…): only the library rows written since come, patched in
   *  (the whole library when too many did). */
  refreshChanged: () => Promise<void>
  /** `auto`: the timer's, quiet (no toast). */
  sync: (o?: { auto?: boolean }) => Promise<void>
  /** Returns new playlist id for create / duplicate. */
  editPlaylist: (edit: PlaylistEdit) => Promise<number | null>
  /** The song's library id once added. */
  addLink: (url: string) => Promise<number | undefined>
  /** Public Spotify playlist / album link: import it and open it. */
  importSpotify: (url: string) => Promise<LinkEnd>
  /** A Deezer, Apple Music or YouTube playlist / album link: a playlist of yours with the songs found on YouTube. */
  importLink: (url: string, from: 'deezer' | 'apple' | 'youtubeList') => Promise<LinkEnd>
  /** Spotify's ticked lists, by `job` (Exportify's file or Spotify's page): the import screen (features/add/ImportScreen). */
  /** On the import screen: Spotify's lists by default, else Apple Music's, the songs not found or a shared list. */
  importSpotifyLists: (job: () => Promise<SpotifyLibraryImport>, kind?: ImportKind) => Promise<void>
  importRun?: ImportRun
  /** Songs YouTube had no version of (track ids). */
  notFound: number[]
  hideImport: () => void
  showImport: () => void
  endImport: () => void
  /** Add music, a list of songs. True when a playlist came out of it. `link`: the pasted link the list was read from. */
  importSongList: (name: string, text: string | null, path: string | null, link?: string) => Promise<boolean | 'canceled'>
  /** Settings › General › Notifications, set by app/settings: errors and toasts with a button only; time × scale. */
  toastPrefs: { important: boolean; scale: number }
  /** Toast for 4 s (with a button 6 s, error 8 s), times toastPrefs.scale. Returns its id (0: not shown). */
  notify: (text: string, opts?: ToastOptions) => number
  dismissToast: (id: number) => void
}

export interface VersionPick {
  id: number
  title: string
  artist: string
}

const offline: SourceStatus = { configured: false, connected: false }

// The toast while the import screen is hidden.
let importToast = 0

const importText = (p: SpotifyProgress | undefined, kind: ImportKind) => {
  if (!p) return tr('Importing…')
  const { list, lists, name, done, total } = p
  // Its songs need no search: the lists count.
  if (kind === 'youtube') return tr('Importing “{name}”… {done} of {total}', { name, done: list, total: lists })
  // None names a service: the songs not found searched again, a list shared with Legato, an app's library file.
  if (kind === 'again') return tr('Searching YouTube… {done} of {total}', { done: p.searched, total: p.toSearch })
  if (kind === 'shared' || kind === 'file') return tr('Importing “{name}”… {done} of {total}', { name, done, total })
  if (kind === 'apple') {
    if (p.matching && p.toSearch) return tr('Apple Music: searching YouTube… {done} of {total}', { done: p.searched, total: p.toSearch })
    return p.matching ? tr('Apple Music, list {list} of {lists}: finding “{name}” on YouTube… {done} of {total}', { list, lists, name, done, total }) : tr('Apple Music, list {list} of {lists}: reading “{name}”… {done} of {total}', { list, lists, name, done, total })
  }
  if (p.matching && p.toSearch) return tr('Spotify: searching YouTube… {done} of {total}', { done: p.searched, total: p.toSearch })
  return p.matching ? tr('Spotify, list {list} of {lists}: finding “{name}” on YouTube… {done} of {total}', { list, lists, name, done, total }) : tr('Spotify, list {list} of {lists}: reading “{name}”… {done} of {total}', { list, lists, name, done, total })
}

/** What a library page filters by: the top bar's text while its token is on. */
export const pageQuery = (s: State) => (s.scoped ? s.query : '')

export const useStore = create<State>((set, get) => {
  // Actions at work: a short one ending during a sync of minutes must not say the sync is over, or another one starts.
  let running = 0
  // Never the same number twice, whatever becomes of `search`: the page answers each once.
  let searches = 0
  /** Run action: busy flag, error capture, reload (whole, or what changed). Returns success. */
  async function run(fn: () => Promise<unknown>, whole = true): Promise<boolean> {
    running++
    set({ busy: true, error: undefined })
    try {
      await fn()
      return true
    } catch (e) {
      set({ error: String(e) })
      return false
    } finally {
      // The read after it failed: the action went through or not all the same, and its own error comes first.
      await (whole ? get().refresh() : get().refreshChanged()).catch((e) => set({ error: get().error ?? String(e) }))
      running--
      set({ busy: running > 0 })
    }
  }

  /** An import behind a toast that counts its songs, with a way out (`counted` writes it). Undefined: it failed, the error line
   *  says why. */
  async function cancelable<Result>(first: string, counted: (done: number, total: number, name?: string) => string, job: () => Promise<Result>): Promise<Result | 'canceled' | undefined> {
    let canceled = false
    let result: Result | undefined
    const shown = get().notify(first, { sticky: true, action: { label: tr('Cancel'), run: () => ((canceled = true), void api.importLinkStop()) } })
    const off = api.onImportProgress((done, total, name) => get().notify(counted(done, total, name), { sticky: true, id: shown }))
    await run(async () => {
      try {
        result = await job()
      } catch (e) {
        // Canceled, whatever the request still on its way then fails with.
        if (canceled || String(e) === 'canceled') return void (canceled = true)
        throw e
      }
    })
    void off.then((f) => f())
    get().dismissToast(shown)
    if (!canceled || result !== undefined) return result
    get().notify(tr('Import canceled'), { kind: 'info' })
    return 'canceled'
  }

  /** Asked later: true while the user is still where they were, no other page opened nor search made. */
  function samePlace() {
    const { view, search } = get()
    return () => get().view === view && get().search?.n === search?.n
  }

  /** The playlist an import made: opened if the user waited for it, else offered in the toast. Called last: the import's
   *  other messages would push its Open out. */
  function showImported(id: number, said: string, waited: boolean, link?: string) {
    const open = () => openPlaylist(id)
    const { search } = get()
    // The link's own Search page holds nothing any more: the user who came back to it goes on to the list, and Back finds
    // the search the link was pasted over, never an empty page.
    const under = search?.q.trim() === link ? search?.under : undefined
    if (waited || (under && get().view.name === 'search')) open()
    if (under) set({ search: under.search, ...(under.page && withoutLastSearch(get().back, get().view, get().fwd)) })
    get().notify(said, waited ? {} : { action: { label: tr('Open'), run: open } })
  }

  // Latest playlist page asked: a slow answer for the previous one must not land on this one.
  let shown = 0
  function loadPlaylist(id: number) {
    const mine = ++shown
    const read = () => mine === shown && set({ playlistReading: false })
    return playlistSongs(id).then((playlistTracks) => void (mine === shown && get().view.name === 'playlist' && set({ playlistTracks }), read()), () => void (waitFailed('playlist'), read()))
  }

  // One library read at a time: each empties Rust's change log, so an answer landing after a newer one would undo it.
  let lane: Promise<unknown> = Promise.resolve()
  function inLane(read: () => Promise<void>) {
    const next = lane.then(read)
    lane = next.catch(() => {})
    return next
  }

  async function readWhole() {
    const [status, { tracks, playlists, orders, merged }, stats, notFound] = await Promise.all([api.sourcesStatus(), api.library(), api.playStats().catch(() => ({})), api.notFound().catch(() => [])])
    set({ status, tracks, ...lists({ playlists, orders }), stats, notFound, libraryRead: true })
    followMergedSongs(merged)
    // The open playlist follows (sync, Find versions, add to YouTube, removals).
    const v = get().view
    if (v.name === 'playlist') void loadPlaylist(v.id)
  }

  async function readChanges() {
    const c = await api.libraryChanges()
    if (!c) return readWhole()
    followMergedSongs(c.merged)
    const before = get()
    const { tracks, playlists, orders } = patchLibrary({ tracks: before.tracks, ...before.raw }, c)
    set({ tracks, ...lists({ playlists, orders }), notFound: await api.notFound().catch(() => before.notFound) })
    if (c.history) set({ stats: await api.playStats().catch(() => get().stats) })
    // The open playlist again only when it changed: its own rows, or one of its songs (rows without a source too).
    const v = get().view
    if (v.name !== 'playlist') return
    const touched = new Set([...c.gone, ...c.tracks.map((t) => t.id)])
    if (shownIds(v.id, before.raw.playlists).some((id) => id in c.orders) || c.playlistsGone.includes(v.id) || before.playlistTracks.some((t) => touched.has(t.id))) await loadPlaylist(v.id)
  }

  // Same lists in, same objects out: memoized pages stay as they are.
  let folded: { raw: Lists; shown: Lists } | undefined
  function lists(raw: Lists) {
    if (folded?.raw.playlists !== raw.playlists || folded.raw.orders !== raw.orders) folded = { raw, shown: oneLiked(raw) }
    return { raw, ...folded.shown }
  }

  function show(view: View) {
    // Your Liked Music beside YouTube Music's: shown as that one.
    const raw = get().raw.playlists
    if (view.name === 'playlist' && view.id === ownLiked(raw)?.id) view = { name: 'playlist', id: youtubeLiked(raw)?.id ?? view.id }
    // Another playlist: its rows, not the last one's, while they load.
    if (view.name === 'playlist' && (get().view.name !== 'playlist' || (get().view as { id: number }).id !== view.id)) set({ playlistTracks: [], playlistReading: true })
    // Leaving the Search page: its text must not filter the next list. Each page gets its token back.
    if (get().view.name === 'search' && view.name !== 'search') set({ query: '' })
    // Back to it: its text again.
    if (view.name === 'search' && get().view.name !== 'search' && get().search) set({ query: get().search!.q })
    set({ view, scoped: true })
    // A playlist, album, artist or mix opened: Home's Jump back in.
    noteList(view)
    if (view.name === 'playlist') loadPlaylist(view.id)
  }

  return {
    view: { name: 'home' },
    notFound: [],
    back: [],
    fwd: [],
    status: { spotify: offline, youtube: offline },
    tracks: [],
    libraryRead: false,
    raw: { playlists: [], orders: {} },
    playlists: [],
    playlistTracks: [],
    playlistReading: false,
    orders: {},
    query: '',
    scoped: true,
    search: null,
    identify: false,
    filter: 'all',
    sort: 'artist',
    playlistSort: 'manual',
    albumView: { filter: 'all', size: 'all', sort: 'name' },
    artistView: { filter: 'all', size: 'all', sort: 'name' },
    seed: 1,
    stats: {},
    busy: false,
    sharing: null,
    toasts: [],
    toastPrefs: { important: false, scale: 1 },

    go: (view) => {
      rememberScroll(get().view)
      set({ back: pushView(get().back, get().view, view), fwd: [] })
      show(view)
    },
    goBack: () => {
      const { back, fwd, view } = get()
      if (!back.length) return
      rememberScroll(view)
      set({ back: back.slice(0, -1), fwd: [view, ...fwd] })
      show(back[back.length - 1])
      restoreScroll(back[back.length - 1])
    },
    goForward: () => {
      const { back, fwd, view } = get()
      if (!fwd.length) return
      rememberScroll(view)
      set({ back: [...back, view], fwd: fwd.slice(1) })
      show(fwd[0])
      restoreScroll(fwd[0])
    },
    setQuery: (query) => set({ query }),
    setScoped: (scoped) => set({ scoped }),
    searchFor: (q, found, pick, asked) => {
      const { view, scoped, search } = get()
      const into = asked ?? (scoped && view.name === 'playlist' ? view.id : undefined)
      const onPage = view.name === 'search'
      const under = isListLink(q) ? { search: search?.under ? search.under.search : search, page: onPage ? !!search?.under?.page : true } : undefined
      set({ search: { q, n: ++searches, found, pick, into, under }, query: q })
      if (get().view.name !== 'search') get().go({ name: 'search' })
    },
    identifySong: () => {
      set({ identify: true })
      if (get().view.name !== 'add') get().go({ name: 'add' })
    },
    setFilter: (filter) => set({ filter }),
    setSort: (sort) => set({ sort, ...(sort === 'random' && { seed: Date.now() }) }),
    setGroupView: (page, patch) => set({ [page]: { ...get()[page], ...patch }, ...(patch.sort === 'random' && { seed: Date.now() }) }),
    setPlaylistSort: (playlistSort) => set({ playlistSort, ...(playlistSort === 'random' && { seed: Date.now() }) }),
    dismissError: () => set({ error: undefined }),

    refresh: () => inLane(readWhole),
    refreshChanged: () => inLane(readChanges),

    async sync({ auto = false } = {}) {
      let report: SyncReport | undefined
      await run(async () => {
        report = await api.sync(auto)
        set({ lastSync: { at: Date.now(), report, auto } })
      })
      if (report && !report.errors.length && !auto) get().notify(tr('Playlists imported: {n}', { n: report.playlists }))
    },
    async addLink(url) {
      let added: [number, string] | undefined
      // Another service's song is found on YouTube first: a few seconds.
      const kind = linkKind(url)
      if (addsSong(kind) && kind !== 'youtube') get().notify(tr('Finding this song on YouTube…'))
      if (!(await run(async () => (added = await api.addLink(url)), false)) || !added) return undefined
      get().notify(tr('Added: {title}', { title: added[1] }))
      return added[0]
    },
    async importSongList(name, text, path, link) {
      const waited = samePlace()
      const r = await cancelable(
        tr('Importing your list… (finding each song on YouTube)'),
        (done, total, list = '') => tr('Importing “{name}”… {done} of {total}', { name: list, done, total }),
        () => api.importSongList(name, text, path),
      )
      if (!r) return false
      if (r === 'canceled') return r
      if (r.playlistId === null) {
        get().notify(r.unsearched ? leftUnsearched(r) : trn(r.songs, 'None of the {n} song was found on YouTube', 'None of the {n} songs were found on YouTube'), { kind: 'error' })
        return false
      }
      if (r.leftOut) get().notify(tr('Songs left out, too many to look up at once: {n}', { n: formatCount(r.leftOut) }), { kind: 'info' })
      if (r.unsearched) get().notify(leftUnsearched(r), { kind: 'info' })
      else if (r.missing.length) get().notify(tr('Not found: {songs}', { songs: r.missing.slice(0, 3).join(', ') + (r.songs - r.found > 3 ? '…' : '') }), { kind: 'info' })
      showImported(r.playlistId, tr('Imported “{name}”: {found} of {songs} songs', { name: r.name, found: r.found, songs: r.songs }), waited(), link)
      return true
    },
    async importSpotify(url) {
      const waited = samePlace()
      const r = await cancelable(
        tr('Importing from Spotify… (finding each song on YouTube)'),
        (done, total) => tr('Importing from {service}… {done} of {total}', { service: 'Spotify', done, total }),
        () => api.importSpotifyLink(url),
      )
      if (!r) return 'lost'
      if (r === 'canceled') return r
      const missing = r.tracks - r.playable - r.unsearched
      const done = trn(r.tracks, 'Imported “{name}”: {n} song', 'Imported “{name}”: {n} songs', { name: r.name })
      const lost = missing ? ` · ${trn(missing, '{n} without a YouTube version', '{n} without a YouTube version')}` : ''
      if (r.unsearched) get().notify(leftUnsearched(r), { kind: 'info' })
      // Spotify's embed shows 100 songs at most.
      if (r.truncated) get().notify(tr('Only the first 100 songs came in: Connect Spotify, in Add music, imports the whole playlist.'), { kind: 'info', action: { label: tr('Connect Spotify'), run: () => get().go({ name: 'add' }) } })
      showImported(r.playlistId, done + lost, waited(), url)
      return 'came'
    },
    async importLink(url, from) {
      const waited = samePlace()
      const service = from === 'deezer' ? 'Deezer' : 'Apple Music'
      // A YouTube playlist's songs are there already: nothing to find.
      const first = from === 'youtubeList' ? tr('Importing…') : tr('Importing from {service}… (finding each song on YouTube)', { service })
      const counted = (done: number, total: number) => (from === 'youtubeList' ? first : tr('Importing from {service}… {done} of {total}', { service, done, total }))
      let single = false
      const r = await cancelable(first, counted, () =>
        api.importLink(url).catch((e) => {
          // A short link that leads to one song: that song is added instead.
          if (!String(e).startsWith(SINGLE_SONG)) throw e
          single = true
          return undefined
        }),
      )
      if (r === 'canceled') return r
      if (single) return (await get().addLink(url)) === undefined ? 'lost' : 'came'
      if (!r) return 'lost'
      if (r.playlistId === null) {
        get().notify(r.unsearched ? leftUnsearched(r) : trn(r.songs, 'None of the {n} song was found on YouTube', 'None of the {n} songs were found on YouTube'), { kind: 'error' })
        return 'lost'
      }
      if (r.unsearched) get().notify(leftUnsearched(r), { kind: 'info' })
      else if (r.missing.length) get().notify(tr('Not found: {songs}', { songs: r.missing.slice(0, 3).join(', ') + (r.songs - r.found > 3 ? '…' : '') }), { kind: 'info' })
      // The link showed (or Apple's page listed) fewer songs than the list has.
      if (r.total > r.songs) get().notify(tr('Only {n} of the {total} songs came in: the link shows no more.', { n: r.songs, total: r.total }), { kind: 'info' })
      showImported(r.playlistId, trn(r.songs, 'Imported “{name}”: {found} of {n} song found', 'Imported “{name}”: {found} of {n} songs found', { name: r.name, found: r.found }), waited(), url)
      return 'came'
    },
    async importSpotifyLists(job, kind) {
      set({ importRun: newRun(kind) })
      let latest: SpotifyProgress | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const beat = () => {
        timer = undefined
        const run = get().importRun
        if (!run || !latest) return
        set({ importRun: advance(run, latest) })
        if (run.hidden) get().notify(importText(latest, run.kind), { sticky: true, id: importToast })
      }
      // The last list read again: each is saved before its searches (Against Liner 13).
      let listShown = 0
      const offDoubt = api.onImportDoubt((d) => {
        const run = get().importRun
        if (run) set({ importRun: { ...run, doubts: [...run.doubts, d] } })
      })
      const off = api.onSpotifyImport((p) => {
        latest = p
        timer ??= setTimeout(beat, BEAT)
        // A list saved: the library has it while the searches go on.
        if (p.matching && p.list !== listShown) {
          listShown = p.list
          get().refreshChanged().catch(() => undefined)
        }
      })
      let r: SpotifyLibraryImport | undefined
      let canceled = false
      const ok = await run(async () => {
        try {
          r = await job()
        } catch (e) {
          if (String(e) !== 'canceled') throw e
          canceled = true
        }
      })
      void off.then((f) => f())
      void offDoubt.then((f) => f())
      clearTimeout(timer)
      const seen = get().importRun
      get().dismissToast(importToast)
      if (canceled) {
        set({ importRun: undefined })
        return void get().notify(tr('Import canceled'), { kind: 'info' })
      }
      if (!ok || !r) return set({ importRun: undefined })
      if (seen && !seen.hidden) return set({ importRun: { ...seen, result: r } })
      // Hidden: the app is in use, the news is a toast.
      set({ importRun: undefined })
      const id = r.playlistId
      if (r.failed.length) get().notify(notRead(r, kind), { kind: 'error' })
      get().notify(summary(r, kind), id === null ? {} : { action: { label: tr('Open'), run: () => openPlaylist(id) } })
    },
    hideImport() {
      const run = get().importRun
      if (!run || run.hidden) return
      set({ importRun: { ...run, hidden: true } })
      importToast = get().notify(importText(run.progress, run.kind), { sticky: true, action: { label: tr('Show'), run: () => get().showImport() } })
    },
    showImport() {
      const run = get().importRun
      if (run) set({ importRun: { ...run, hidden: false } })
      get().dismissToast(importToast)
    },
    endImport: () => set({ importRun: undefined }),
    notify(said, { kind = 'ok', action, sticky, guarded, id: again } = {}) {
      const { important, scale } = get().toastPrefs
      if (important && kind !== 'error' && !action && again === undefined) return 0
      // Errors often come raw from Rust (notify(String(e))): said in plain words.
      const text = kind === 'error' ? inPlainWords(said) : said
      const id = again ?? ++toastId
      if (again !== undefined) {
        set({ toasts: get().toasts.map((t) => (t.id !== again ? t : sticky ? { ...t, text } : { ...t, text, kind, action, sticky })) })
      } else {
        // Same text again: replace, don't stack. Not the removals: each has its own Undo.
        const rest = get().toasts.filter((t) => t.text !== text || (t.kind === 'removed' && t.action))
        set({ toasts: roomFor([...rest, { id, text, kind, action, sticky, guarded }]) })
      }
      if (!sticky) setTimeout(() => get().dismissToast(id), (guarded ? 15_000 : kind === 'error' ? 8000 : action ? 6000 : 4000) * scale)
      return id
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
    async rate(trackId, stars, say) {
      const before = get().stats[trackId]
      const put = (v: PlayStats[number] | undefined) => {
        const next = { ...get().stats }
        if (v) next[trackId] = v
        else delete next[trackId]
        set({ stats: next })
      }
      put([before?.[0] ?? 0, before?.[1] ?? 0, stars])
      try {
        await api.setRating(trackId, stars)
        if (say) get().notify(stars ? tr('Rated: {stars}', { stars: starsText(stars) }) : tr('Rating removed'))
      } catch (e) {
        put(before)
        get().notify(String(e), { kind: 'error' })
      }
    },
    async editPlaylist(edit) {
      let id: number | null = null
      // The open playlist comes again with the changes when it is the one edited.
      await run(async () => (id = await api.editPlaylist(edit)), false)
      return id
    },
  }
})

/** From a toast's Open: nothing when the playlist was deleted since. */
export function openPlaylist(id: number) {
  const { raw, go } = useStore.getState()
  if (raw.playlists.some((p) => p.id === id)) go({ name: 'playlist', id })
}

/** A playlist's songs as its page shows them: the account's Liked Music with yours folded in. */
export async function playlistSongs(id: number): Promise<LibraryTrack[]> {
  const ids = shownIds(id, useStore.getState().raw.playlists)
  if (ids.length === 1) return api.playlistTracks(id)
  const [own, account] = await Promise.all(ids.map((i) => api.playlistTracks(i)))
  return fold(own, account, (t) => t.id)
}
