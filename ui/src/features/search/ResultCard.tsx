import { playlistSongs, useStore } from '../../app/store'
import type { SearchHit } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { formatDuration } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { MediaCard } from '../../shared/ui/Section'
import { PlaylistCover } from '../library/PlaylistCover'
import { albumMenu, hitMenu, playlistMenu, tracksMenu } from '../menus'
import { playAlbum } from '../library/albumOrder'
import { playWhenReady } from '../player/playWhenReady'
import { usePlayer } from '../player/store'
import { YouTubeCard } from '../ytm/YouTubeCard'
import type { Card } from './rank'
import { lineOf } from './results'
import { PickButton, useAdd } from './SongRow'

/** The least a card is wide, px: a cover, a video. */
export const CARD = 148
export const VIDEO = 212
const COVER = 176

/** An artist, an album or a playlist: yours says so, YouTube Music's says who made it. */
export function ResultCard({ card, sub = tr('In your library') }: { card: Card; sub?: string }) {
  const { go } = useStore.getState()
  const play = usePlayer((s) => s.playTracks)
  if ('item' in card) return <YouTubeCard item={card.item} fill sub={lineOf(card.item)} />
  if ('playlist' in card) {
    const { playlist } = card
    return <MediaCard fill title={playlist.name} sub={sub} art={<PlaylistCover p={playlist} size={COVER} big />} onOpen={() => go({ name: 'playlist', id: playlist.id })} onPlay={() => void playWhenReady(playlistSongs(playlist.id))} menu={() => playlistMenu(playlist)} />
  }
  if ('album' in card) {
    const { album, artist, tracks } = card.album
    return <MediaCard fill title={album} sub={`${artistName(artist)} · ${sub}`} art={<Cover title={album} art={trackArt(tracks[0])} size={COVER} />} onOpen={() => go({ name: 'album', album, artist })} onPlay={() => playAlbum(tracks)} menu={() => albumMenu(tracks)} />
  }
  const { artist, tracks, cover } = card.artist
  return <MediaCard round fill title={artistName(artist)} sub={sub} art={<Cover artist title={artist} art={trackArt(cover)} size={COVER} className="rounded-full!" />} onOpen={() => go({ name: 'artist', artist })} onPlay={() => play(tracks, 0)} menu={() => tracksMenu(tracks)} />
}

/** A YouTube result as a 16:9 card (thumbnails are 4:3 with bars: the crop drops them); grey on hover like Media/Card. */
export function VideoCard({ hit, onPlay, onPick }: { hit: SearchHit; onPlay: () => void; onPick?: () => Promise<void> }) {
  const src = trackArt({ ...hit, id: hit.libraryId ?? undefined })[0]
  const { add, busy } = useAdd(hit)
  return (
    <li onContextMenu={onMenu(() => hitMenu(hit, add, busy, onPlay))} className="min-w-0">
      <button data-result aria-label={tr('Play {title}', { title: hit.title })} onClick={onPlay} className="flex w-full flex-col gap-2.5 rounded-lg p-3 text-start transition-colors hover:bg-raised">
        <span className="relative block aspect-video overflow-hidden rounded-cover border border-line-soft bg-recess">
          {src && <img src={src} alt="" loading="lazy" crossOrigin="anonymous" className="size-full object-cover" />}
          {hit.durationMs && <span className="absolute end-1.5 bottom-1.5 rounded bg-black/80 px-1.5 text-[0.6875rem] text-white tabular-nums">{formatDuration(hit.durationMs)}</span>}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium">{hit.title}</span>
          <span className="truncate text-[0.8125rem] text-ink-3">{artistName(hit.artist)}</span>
        </span>
      </button>
      {onPick && <PickButton onPick={onPick} className="mx-3" />}
    </li>
  )
}
