import type { LibraryPlaylist, YtmPlaylistChange, YtmPlaylistDetails } from '../../shared/api'

/** The playlist's name, description and privacy as typed. */
export type DetailsForm = Omit<YtmPlaylistDetails, 'owned'>

/** An imported YouTube playlist has details to change on the account; Liked Music and one made here have none. */
export const hasDetails = (p: LibraryPlaylist) => p.source === 'youtube' && !p.custom && !p.sourceId.startsWith('LM')

/** What YouTube Music takes in a name, and the library too (100 characters). */
export const nameOk = (name: string) => !!name.trim() && [...name.trim()].length <= 100 && !/[<>]/.test(name)

/** Only what differs from what the account has; null: nothing to send, or a new name it wouldn't take. */
export function changeOf(was: DetailsForm, form: DetailsForm): YtmPlaylistChange | null {
  const change: YtmPlaylistChange = {}
  if (form.name.trim() !== was.name.trim()) {
    if (!nameOk(form.name)) return null
    change.name = form.name.trim()
  }
  if (form.description !== was.description) change.description = form.description
  if (form.privacy !== was.privacy) change.privacy = form.privacy
  return Object.keys(change).length ? change : null
}
