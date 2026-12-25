import type { YtmArtist, YtmArtistLink } from '../../shared/api'
import { fold } from '../../shared/format'

/**
 * Is this artist among those the account follows? undefined: can't tell. Their page and its follow button may have two
 * ids, and the list may use either; the same name under a third id is theirs or a namesake's.
 */
export function isFollowed(list: YtmArtistLink[], { name, channel, followId }: Pick<YtmArtist, 'name' | 'channel' | 'followId'>): boolean | undefined {
  if (list.some((artist) => artist.channel && (artist.channel === channel || artist.channel === followId))) return true
  return list.some((artist) => fold(artist.name) === fold(name)) ? undefined : false
}
