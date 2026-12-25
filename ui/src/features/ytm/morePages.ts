import { create } from 'zustand'
import { api, type Shelf, type YtmMore } from '../../shared/api'
import { inPlainWords } from '../../shared/diag'
import { waitFailed } from '../../shared/loadTimes'
import { once } from '../search/results'

interface MorePages {
  shelves: Shelf[]
  /** The next page's token; null: all read, undefined: nothing read yet. */
  next?: string | null
  busy: boolean
  error?: string
  /** The next page, one request: when it opens, at the end of a scroll, or pressed for (`again`: after a failure too). */
  read: (again?: boolean) => Promise<void>
}

const count = (shelves: Shelf[]) => shelves.reduce((sum, shelf) => sum + shelf.items.length, 0)

/** A next page's shelves after the ones read: the rest of a grid comes without a title and goes on with the last one. */
function joined(read: Shelf[], [first, ...others]: Shelf[]): Shelf[] {
  const last = read.at(-1)
  if (!first) return read
  if (!last || first.title) return [...read, first, ...others]
  return [...read.slice(0, -1), { ...last, items: once([...last.items, ...first.items]) }, ...others]
}

/** What is behind a "More" link, read page by page. */
export const morePages = (more: YtmMore) =>
  create<MorePages>((set, get) => ({
    shelves: [],
    busy: false,
    async read(again = false) {
      const { shelves: before, next: token, busy, error } = get()
      if (busy || token === null || (error && !again)) return
      set({ busy: true, error: undefined })
      try {
        const page = await api.ytmMore(more, token)
        const shelves = joined(before, page.shelves)
        // A page of repeats ends the list: the next ones would be asked for nothing.
        set({ shelves, next: count(shelves) > count(before) ? page.next : null, busy: false })
      } catch (e) {
        waitFailed('ytm')
        set({ busy: false, error: inPlainWords(e) })
      }
    },
  }))
