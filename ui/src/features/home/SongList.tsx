import { Play } from '@phosphor-icons/react'
import type { LibraryTrack } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { trackArt } from '../../shared/art'
import { tr } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { trackMenu } from '../menus'
import { usePlayer } from '../player/store'

export function PlayAll({ tracks }: { tracks: LibraryTrack[] }) {
  return (
    // The phone keeps the icon: the section's title needs the room.
    <button onClick={() => usePlayer.getState().playTracks(tracks, 0)} className="flex items-center gap-1.5 rounded-full border border-line px-3.5 py-1.5 text-[0.8125rem] font-medium transition hover:bg-raised phone:p-2">
      <Play size={12} weight="fill" /> <span className="phone:sr-only">{tr('Play all')}</span>
    </button>
  )
}

/** Songs as rows (YouTube Music's Quick picks layout): a click plays the list from there. */
export function SongList({ tracks }: { tracks: LibraryTrack[] }) {
  const play = usePlayer((s) => s.playTracks)
  return (
    <ul className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4">
      {tracks.map((t, i) => (
        <li key={t.id} onContextMenu={onMenu(() => trackMenu(t, { list: tracks, index: i }))}>
          <button onClick={() => play(tracks, i)} className="group flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-raised">
            <span className="relative shrink-0">
              <Cover title={t.album ?? t.title} art={trackArt(t)} size={48} />
              <span aria-hidden className="absolute inset-0 grid place-items-center rounded-cover bg-black/45 text-white opacity-0 group-hover:opacity-100">
                <Play weight="fill" size={18} />
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{t.title}</span>
              <span className="truncate text-[0.8125rem] text-ink-2">{t.album ? `${artistName(t.artist)} · ${t.album}` : artistName(t.artist)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
