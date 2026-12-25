import { create } from 'zustand'
import { CastDialog, CreditsDialog, DuplicatesDialog, EditInfo, PlaylistDetailsDialog } from '../../app/pages'
import { PageBoundary } from '../../app/PageBoundary'
import type { LibraryTrack } from '../../shared/api'

// The duplicate finder and Edit song info seen from outside: what opens them, where App mounts them. The dialogs load
// on first use.

/** What the finder looks at: the whole library, or some songs (a playlist, a list, a selection). */
export interface DupeScope {
  /** Where (dialog title): "Duplicates in Chill". */
  name?: string
  /** Songs looked at (library ids); none = the whole library. */
  ids?: number[]
  /** Custom playlist: the same song more than once in it can go too. */
  playlistId?: number
}

const useDupes = create<{ scope: DupeScope | null }>(() => ({ scope: null }))
/** Opens the duplicate finder (right-click on playlists, lists, selections: user's request 2026-10-23). */
export const findDuplicates = (scope: DupeScope = {}) => useDupes.setState({ scope })

/** Mounted once (App): the finder wherever it was opened from. */
export function DuplicatesHost() {
  const scope = useDupes((s) => s.scope)
  return (
    scope && (
      <PageBoundary fallback={null}>
        <DuplicatesDialog scope={scope} onClose={() => useDupes.setState({ scope: null })} />
      </PageBoundary>
    )
  )
}

const useCredits = create<{ track: LibraryTrack | null }>(() => ({ track: null }))

/** Right-click › Credits…: who wrote, produced and played on a song (MusicBrainz, asked as it opens). */
export const showCredits = (track: LibraryTrack) => useCredits.setState({ track })

/** Mounted once in App. */
export function CreditsHost() {
  const track = useCredits((s) => s.track)
  return (
    track && (
      <PageBoundary fallback={null}>
        <CreditsDialog track={track} onClose={() => useCredits.setState({ track: null })} />
      </PageBoundary>
    )
  )
}

const useEditInfo = create<{ tracks: LibraryTrack[] | null }>(() => ({ tracks: null }))

/** Right-click › Edit song info, on local files: one song, or several (an album, a selection) in their order. */
export const editInfo = (tracks: LibraryTrack[]) => useEditInfo.setState({ tracks })

/** Mounted once in App. */
export function EditInfoHost() {
  const tracks = useEditInfo((s) => s.tracks)
  return (
    tracks && (
      <PageBoundary fallback={null}>
        <EditInfo tracks={tracks} onClose={() => useEditInfo.setState({ tracks: null })} />
      </PageBoundary>
    )
  )
}

const usePlaylistDetails = create<{ id: number | null }>(() => ({ id: null }))

/** Edit on YouTube Music…, on an imported YouTube playlist (`id`: its row here). */
export const editPlaylistDetails = (id: number) => usePlaylistDetails.setState({ id })

/** Mounted once in App. */
export function PlaylistDetailsHost() {
  const id = usePlaylistDetails((s) => s.id)
  return (
    id !== null && (
      <PageBoundary fallback={null}>
        <PlaylistDetailsDialog id={id} onClose={() => usePlaylistDetails.setState({ id: null })} />
      </PageBoundary>
    )
  )
}

const useCast = create<{ open: boolean }>(() => ({ open: false }))
/** Opens the cast box (player menu › Cast to speakers…). */
export const openCast = () => useCast.setState({ open: true })

/** Mounted once in App. */
export function CastHost() {
  const open = useCast((s) => s.open)
  return (
    open && (
      <PageBoundary fallback={null}>
        <CastDialog onClose={() => useCast.setState({ open: false })} />
      </PageBoundary>
    )
  )
}
