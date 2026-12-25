import { usePlayer } from '../features/player/store'
import { MAX_BACK } from './navHistory'
import { useStore, type View } from './store'
import { readStored, writeStored } from '../shared/stored'
import { onScreen } from '../shared/screen'
import { linkKind, songLink } from '../features/welcome/firstRun'
import { rememberScroll, restoreScroll, scrollEntries, seedScroll } from './scrollMemory'

/** Where the app was: screen, Now Playing open, and (kept beside them) the Back stack and the pages' scroll. Per device (window state), localStorage. */
interface Screen {
  view: View
  full: boolean
  /** The Search page's words, when it was shown: asked again as it comes back (docs/comeback.md). */
  search?: string
}

/** Words typed, not a link: a link pasted in the bar imports or adds, which coming back must never do again. */
export const plainWords = (text: string | undefined): text is string => !!text?.trim() && linkKind(text) === null && !songLink(text)

const KEY = 'screen'

// Read once at import, before anything saves: the start screen applied on settings load used to overwrite it.
const atLaunch: unknown = readStored<unknown>(KEY, null)
const VIEWS = ['home', 'add', 'search', 'addons', 'mixes', 'mix', 'radio', 'podcasts', 'tv', 'books', 'stats', 'history', 'smart', 'notFound', 'health', 'songs', 'albums', 'album', 'artists', 'artist', 'playlist', 'settings', 'ytmList', 'ytmMore', 'explore', 'ytmLibrary'] as const

/** Stored screen → view still valid today (playlist deleted since: no). */
export function validScreen(raw: unknown, playlistIds: number[]): Screen | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { view?: Record<string, unknown>; full?: unknown; search?: unknown }
  const v = r.view
  if (!v || !VIEWS.includes(v.name as (typeof VIEWS)[number])) return null
  if (v.name === 'playlist' && !playlistIds.includes(v.id as number)) return null
  if (v.name === 'mix' && typeof v.id !== 'string') return null
  if ((v.name === 'album' || v.name === 'artist') && typeof v.artist !== 'string') return null
  if (v.name === 'artist' && v.channel !== undefined && typeof v.channel !== 'string') return null
  // Rust checks the ids themselves before a request.
  if (v.name === 'ytmList' && (typeof v.title !== 'string' || typeof (v.list as { type?: unknown } | null)?.type !== 'string')) return null
  if (v.name === 'ytmMore' && (typeof v.title !== 'string' || typeof (v.more as { id?: unknown } | null)?.id !== 'string')) return null
  if (v.name === 'ytmLibrary' && v.part !== undefined && typeof v.part !== 'string') return null
  if (v.name === 'settings' && typeof v.section !== 'string') return null
  // The Search page with nothing to ask again (an older version's screen, a link): not worth reopening empty.
  const search = typeof r.search === 'string' ? r.search : undefined
  if (v.name === 'search') return plainWords(search) ? { view: { name: 'search' }, full: r.full === true, search } : null
  // Search highlight (and an older version's Spotify wizard): not worth reopening.
  // Themes merged into Appearance (2026-10-21); Advanced split into General and Playback (2026-10-22); Shield into Privacy
  // (2026-12-16).
  const moved: Record<string, string> = { themes: 'appearance', advanced: 'playback', shield: 'privacy' }
  // A page older versions don't know is saved as its old neighbour, the real one beside it (`page`, see storedView).
  const section = typeof v.page === 'string' ? v.page : (v.section as string)
  const view = (v.name === 'settings' ? { name: 'settings', section: moved[section] ?? section } : v) as View
  return { view, full: r.full === true }
}

/** Settings pages newer than some installed versions, and where those versions find their rows. */
const OLDER_PAGE: Record<string, string> = { player: 'appearance' }

/** The view as saved: a page an older version doesn't know (it would fail on it, after a switch back to Stable) is
 *  saved as the page that held its rows, the real one in `page`, which only this version reads. */
export function storedView(view: View): View {
  if (view.name !== 'settings' || !(view.section in OLDER_PAGE)) return view
  return { ...view, section: OLDER_PAGE[view.section], page: view.section } as View
}

/** A stored back stack, read back at launch: each page checked like a restored screen (a deleted playlist drops out), the oddities dropped, the last `MAX_BACK` kept. */
export function validBack(raw: unknown, playlistIds: number[]): View[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((v) => validScreen({ view: v }, playlistIds)?.view ?? []).slice(-MAX_BACK)
}

/** After launch (settings, library and resume done): same screen, at the same place, Now Playing open if it was. */
export function restoreScreen() {
  const saved = validScreen(atLaunch, useStore.getState().playlists.map((p) => p.id))
  if (!saved) return
  seedScroll((atLaunch as { scroll?: unknown }).scroll)
  if (saved.search) useStore.getState().searchFor(saved.search)
  else useStore.getState().go(saved.view)
  restoreScroll(saved.view)
  // The pages before it come back too: after the app was killed and reopened, Back still goes back a page instead of leaving.
  useStore.setState({ back: validBack((atLaunch as { back?: unknown } | null)?.back, useStore.getState().playlists.map((p) => p.id)) })
  if (saved.full && usePlayer.getState().now) usePlayer.getState().setFull(true)
}

/** Any navigation closes Now Playing: logo, shortcuts, menus and toasts all just call go. A new search too, even with the
 * search page already under the player (no navigation then). Returns cleanup. */
export function startClosingPlayerOnNavigate(): () => void {
  return useStore.subscribe((s, p) => {
    if ((s.view !== p.view || s.search?.n !== p.search?.n) && usePlayer.getState().full) usePlayer.getState().setFull(false)
  })
}

/** Keeps the stored screen current. Returns cleanup. */
export function startScreenSaving(): () => void {
  // withScroll: the page shown is the one on screen (not while `view` changes: the old page is still drawn then).
  const save = (withScroll: boolean) => {
    const view = useStore.getState().view
    if (withScroll) rememberScroll(view)
    const words = useStore.getState().search?.q
    const search = view.name === 'search' && plainWords(words) ? words : undefined
    writeStored(KEY, { view: storedView(view), full: usePlayer.getState().full, back: useStore.getState().back.slice(-MAX_BACK).map(storedView), scroll: scrollEntries(), search })
  }
  const a = useStore.subscribe((s, p) => (s.view !== p.view || s.search !== p.search) && save(false))
  const b = usePlayer.subscribe((s, p) => s.full !== p.full && save(false))
  // Leaving the screen (the phone) or the page: Android may end the app before it comes back (docs/comeback.md).
  const c = onScreen((on) => !on && save(true))
  const leave = () => save(true)
  window.addEventListener('pagehide', leave)
  return () => {
    a()
    b()
    c()
    window.removeEventListener('pagehide', leave)
  }
}
