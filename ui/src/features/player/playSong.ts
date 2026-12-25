import { useStore } from '../../app/store'
import type { LibraryTrack } from '../../shared/api'
import { parseCriteria } from '../search/criteria'
import { nameRadio, similarForQueue } from './radio'
import type { Via } from './sources'
import { canPlay, usePlayer } from './store'

/** Songs like it put behind a song played from a search; the end of Up next goes on from there (autoplay.ts). */
const MORE = 15
/** The pages whose songs the top bar's text filters. */
const FILTERED = ['songs', 'playlist', 'health']

/** The text the songs on screen were found by: the Search page's, or a library page's own filter. '' = no search. */
function searchedText(): string {
  const { view, search, query, scoped } = useStore.getState()
  if (view.name === 'search') return search?.q ?? ''
  return scoped && FILTERED.includes(view.name) ? query : ''
}

/**
 * ONE song played from a list (a click, Enter, its menu's Play). Found by words typed in a search: the song at once, then songs
 * like it; the other matches are not what was asked for. Without words (criteria alone too): the list from that song.
 * `text`: what was typed, for a caller that empties the field first (the top bar).
 */
export async function playSong(list: LibraryTrack[], index: number, { via, text = searchedText() }: { via?: Via; text?: string } = {}): Promise<void> {
  const { playTracks } = usePlayer.getState()
  if (!parseCriteria(text).words) return playTracks(list, index, via)
  const at = list.findIndex((t, i) => i >= index && canPlay(t))
  if (at < 0) return
  const alone = [list[at]]
  playTracks(alone, 0, at === index ? via : undefined)
  // In a listening room as a guest nothing was played: nothing to ask for.
  if (usePlayer.getState().list !== alone) return
  nameRadio(list[at].title)
  const more = await similarForQueue(alone, 0, MORE).catch(() => [])
  // The queue changed while the answer came: it is not this song's any more.
  if (more.length && usePlayer.getState().list === alone) usePlayer.getState().enqueue(more, false, false)
}
