import { Playlist } from '@phosphor-icons/react'
import { useEffect, useMemo } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { playlistKey, type LibraryPlaylist } from '../../shared/api'
import { coverImage, trackArt } from '../../shared/art'
import { Cover } from '../../shared/ui/Cover'
import { CoverGrid } from '../../shared/ui/CoverGrid'
import { CoverSplit } from '../../shared/ui/CoverSplit'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { layoutOf, useCoverLayouts } from './coverLayouts'
import { coverTracks, shownMode } from './covers'

// Under this size two triangles can't be told apart.
const SPLIT_FROM = 24

/**
 * Playlist icon as chosen (right-click › Cover): first song (the default), grid of 4, a layout of several songs
 * (`coverLayouts.ts`), or a picked image. big = page
 * header. With no song to show: the playlist's or its service's icon.
 */
export function PlaylistCover({ p, size, big = false }: { p: LibraryPlaylist; size: number; big?: boolean }) {
  const pick = useSettings((s) => s.settings.playlistCovers[playlistKey(p)])
  const ids = useStore((s) => s.orders[p.id])
  const tracks = useStore((s) => s.tracks)
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks])
  // 2026-11-29, the owner: the first song's cover by default. A grid with fewer than 4 songs shows it too.
  const mode = shownMode(pick)
  const order = pick?.order ?? 'playlist'
  const { layouts, asked, load } = useCoverLayouts()
  useEffect(() => void (asked || load()), [asked, load])
  const layout = layoutOf(pick, layouts, playlistKey(p))
  const wanted = layout === 'split' ? 2 : mode === 'grid' ? 4 : 1
  const songs = useMemo(() => (mode === 'image' && pick?.image ? [] : coverTracks(ids, byId, order, wanted)), [mode, pick?.image, ids, byId, order, wanted])
  const round = big ? '' : 'rounded-[4px]!'

  if (mode === 'image' && pick?.image) return <Cover title={p.name} art={[coverImage(pick.image)]} size={size} eager={big} className={round} />
  if (layout === 'split' && songs.length === 2 && size >= SPLIT_FROM) return <CoverSplit arts={songs.map(trackArt)} size={size} className={round} />
  if (mode === 'grid' && songs.length === 4)
    return <CoverGrid arts={songs.map(trackArt)} size={size} className={round} />
  if (songs.length) return <Cover title={p.name} art={trackArt(songs[0])} size={size} eager={big} className={round} />
  if (big) return <Cover title={p.name} size={size} />
  return p.custom ? <Playlist size={15} /> : <SourceIcon source={p.source} size={14} />
}
