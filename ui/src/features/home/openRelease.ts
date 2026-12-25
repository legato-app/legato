import { useStore } from '../../app/store'
import { api, type HomeItem, type NewRelease } from '../../shared/api'
import { primaryArtist } from '../library/filter'
import { searchForm } from '../search/match'
import { isAlbum } from '../ytm/lists'
import { artistsOf } from '../ytm/yourArtists'
import { pageOf } from '../ytm/YouTubeCard'

type Named = Pick<NewRelease, 'title' | 'artist'>

/** The album of that very title and artist, however MusicBrainz and YouTube Music write them (accents, quotes, capitals). */
export function albumNamed(items: HomeItem[], { title, artist }: Named): HomeItem | undefined {
  const by = searchForm(primaryArtist(artist))
  return items.find((item) => item.list && isAlbum(item.list) && searchForm(item.title) === searchForm(title) && artistsOf(item).some((name) => searchForm(primaryArtist(name)) === by))
}

/** Opens a release on its YouTube Music page: one search for it. Not there, or no answer: the Search page, as typed. */
export async function openRelease(release: Named) {
  const words = `${release.artist} ${release.title}`
  const { view } = useStore.getState()
  const sections = await api.ytmSearch(words, 'albums').then((found) => found.sections, () => [])
  // Another page opened meanwhile: the listener is elsewhere.
  if (useStore.getState().view !== view) return
  const album = albumNamed(sections.flatMap((section) => section.items), release)
  if (album) pageOf(album)?.()
  else useStore.getState().searchFor(words)
}
