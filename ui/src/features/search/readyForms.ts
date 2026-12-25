import type { LibraryTrack } from '../../shared/api'
import { prepare } from './prepare'

/** Not every web view has it (Safari's): short turns between the page's own then. */
const whenIdle: (run: (turn: Pick<IdleDeadline, 'timeRemaining'>) => void) => number = window.requestIdleCallback ?? ((run) => window.setTimeout(() => run({ timeRemaining: () => 0 }), 50))
const cancelIdle: (handle: number) => void = window.cancelIdleCallback ?? window.clearTimeout

/**
 * What a search reads (`prepare`) made while the app is idle: made all at once by the first letter typed, it froze it
 * (80 ms at 10,000 songs on a fast PC). From the search field's first focus on, for what a sync brings too:
 * who never searches doesn't pay their memory. Returns cleanup.
 */
export function startReadyForms(library: () => LibraryTrack[], subscribe: (changed: () => void) => () => void): () => void {
  let stop = () => document.removeEventListener('focusin', focused)
  const inSearch = (target: EventTarget | null) => !!(target as Element | null)?.matches?.('[data-search]')
  function focused({ target }: { target: EventTarget | null }) {
    if (!inSearch(target)) return
    stop()
    stop = makeForms(library, subscribe)
  }
  document.addEventListener('focusin', focused)
  // Clicked before this started.
  focused({ target: document.activeElement })
  return () => stop()
}

function makeForms(library: () => LibraryTrack[], subscribe: (changed: () => void) => () => void): () => void {
  let tracks: LibraryTrack[] | undefined
  let handle: number | undefined
  const turn = (idle: Pick<IdleDeadline, 'timeRemaining'>) => {
    handle = undefined
    if (!prepare(tracks!, () => idle.timeRemaining() > 2)) handle = whenIdle(turn)
  }
  const look = () => {
    if (library() === tracks) return
    tracks = library()
    if (tracks.length) handle ??= whenIdle(turn)
  }
  look()
  const off = subscribe(look)
  return () => {
    off()
    if (handle !== undefined) cancelIdle(handle)
  }
}
