import { useStore } from '../../app/store'
import { api, type SpotifyLibraryImport } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'

/** Rust's word (music_core::sync OTHER_LISTS) for the lists YouTube Music didn't show at all. */
const OTHER_LISTS = 'Its other playlists'

/** The first sign-in's playlists through `show`, the import screen. False: canceled, or nothing came in. */
export async function firstImport(show: (job: () => Promise<SpotifyLibraryImport>, kind: 'youtube') => Promise<void>): Promise<boolean> {
  let done = false
  // As a sync: Settings says when, and the 15-minute one counts from here, longer when Google refused or the user stopped it.
  const synced = (playlists: number, refused: boolean) => useStore.setState({ lastSync: { at: Date.now(), report: { playlists, errors: [], refused, likesGivenUp: 0 } } })
  await show(async () => {
    try {
      const read = await api.ytmImport()
      synced(read.lists, read.failed.length > 0)
      done = true
      return { ...read, failed: read.failed.map((name) => (name === OTHER_LISTS ? tr('its other playlists') : name)) }
    } catch (e) {
      synced(useStore.getState().importRun?.progress?.list ?? 0, true)
      throw e
    }
  }, 'youtube')
  return done
}
