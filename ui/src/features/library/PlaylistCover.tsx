import { Playlist } from '@phosphor-icons/react'
import { useEffect, useMemo, type ComponentType } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { playlistKey, type LibraryPlaylist } from '../../shared/api'
import { coverImage, trackArt } from '../../shared/art'
import { Cover } from '../../shared/ui/Cover'
import { CoverAura } from '../../shared/ui/CoverAura'
import { CoverGrid } from '../../shared/ui/CoverGrid'
import { CoverSplit } from '../../shared/ui/CoverSplit'
import { CoverStack } from '../../shared/ui/CoverStack'
import { CoverStrips } from '../../shared/ui/CoverStrips'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { layoutOf, useCoverLayouts, type CoverLayout } from './coverLayouts'
import { coverTracks, shownMode } from './covers'

// Each layout: the songs it takes, the fewest it needs, and the size under which the first cover alone is drawn
// (two triangles, or a cascade, can't be told apart smaller).
const LAYOUTS: Record<CoverLayout, { takes: number; needs: number; from: number; draw: ComponentType<{ arts: string[][]; name: string; size: number; className?: string }> }> = {
  split: { takes: 2, needs: 2, from: 24, draw: CoverSplit },
  stack: { takes: 3, needs: 2, from: 32, draw: CoverStack },
  strips: { takes: 6, needs: 3, from: 32, draw: CoverStrips },
  // With no readable cover, the name gives the colours: an empty playlist has its aura too.
  aura: { takes: 4, needs: 0, from: 0, draw: CoverAura },
}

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
  const arranged = layout && LAYOUTS[layout]
  const wanted = arranged ? arranged.takes : mode === 'grid' ? 4 : 1
  const songs = useMemo(() => (mode === 'image' && pick?.image ? [] : coverTracks(ids, byId, order, wanted)), [mode, pick?.image, ids, byId, order, wanted])
  const round = big ? '' : 'rounded-[4px]!'

  if (mode === 'image' && pick?.image) return <Cover title={p.name} art={[coverImage(pick.image)]} size={size} eager={big} className={round} />
  if (arranged && songs.length >= arranged.needs && size >= arranged.from) return <arranged.draw arts={songs.map(trackArt)} name={p.name} size={size} className={round} />
  if (mode === 'grid' && !layout && songs.length === 4)
    return <CoverGrid arts={songs.map(trackArt)} size={size} className={round} />
  if (songs.length) return <Cover title={p.name} art={trackArt(songs[0])} size={size} eager={big} className={round} />
  if (big) return <Cover title={p.name} size={size} />
  return p.custom ? <Playlist size={15} /> : <SourceIcon source={p.source} size={14} />
}
