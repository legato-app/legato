import type { HomeItem, YtmArtistLink } from '../../shared/api'
import { fold } from '../../shared/format'
import { allArtists } from '../library/filter'

/** Who an album is by; one that links nobody still names them on its line ("Album • Glass Harbour"). */
export const artistsOf = ({ by, subtitle }: Pick<HomeItem, 'by' | 'subtitle'>) => (by.length ? by.map((artist) => artist.name) : subtitle.split(' • ').slice(1))

/** `items` in two, each in its order: by artists the listener follows or has (`mine`: their songs' artists), and the others. */
export function byYourArtists(items: HomeItem[], followed: YtmArtistLink[], mine: Iterable<string>): { yours: HomeItem[]; others: HomeItem[] } {
  const channels = new Set(followed.flatMap(({ channel }) => channel ?? []))
  // One just followed has no name yet.
  const names = new Set([...followed.map((artist) => artist.name), ...mine].filter(Boolean).flatMap(allArtists).map(fold))
  const isYours = (item: HomeItem) => item.by.some(({ channel }) => channel && channels.has(channel)) || artistsOf(item).some((name) => allArtists(name).some((artist) => names.has(fold(artist))))
  const yours = items.filter(isYours)
  return { yours, others: items.filter((item) => !yours.includes(item)) }
}
