import { CheckCircle, Play, PlusCircle } from '@phosphor-icons/react'
import { useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import type { SearchHit } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { formatDuration } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { addToItems, hitMenu, trackMenu } from '../menus'
import { PlayingMark } from '../player/PlayingMark'
import { remoteTrack, usePlayer } from '../player/store'
import { rowOf, songOf, type Found } from './rank'
import { addHit, trackOf } from './searchPage'

const SOURCES = ['youtube', 'apple', 'spotify', 'local', 'server'] as const

/** Where a song will come: as tall, nothing said. */
export const WaitingRow = () => (
  <li aria-hidden data-wait className="flex min-h-14 items-center gap-3 px-2">
    <span className="size-10 shrink-0 rounded-cover bg-raised" />
    <span className="flex flex-1 flex-col gap-2">
      <span className="h-3 w-2/5 rounded bg-raised" />
      <span className="h-2.5 w-1/4 rounded bg-raised" />
    </span>
  </li>
)

/** Songs not found › Find this song: what replaces the rest on each result. */
export function PickButton({ onPick, className = '' }: { onPick: () => Promise<void>; className?: string }) {
  const [busy, setBusy] = useState(false)
  const pick = () => {
    setBusy(true)
    void onPick().finally(() => setBusy(false))
  }
  return (
    <Button variant="ghost" className={`h-8 shrink-0 px-3 ${className}`} disabled={busy} onClick={pick}>
      {tr('Use this version')}
    </Button>
  )
}

/** Adds a catalog's song to the library, once however many presses; `onAdded`: where it is said, its row by default. */
export function useAdd(hit: SearchHit | undefined, onAdded?: (libraryId: number) => void) {
  const [busy, setBusy] = useState(false)
  const add = () => {
    if (!hit || busy) return
    setBusy(true)
    void addHit(hit, onAdded).finally(() => setBusy(false))
  }
  return { add, busy }
}

/** One place, two states: + adds the song to the library, then the tick opens the playlists to put it in. */
export function KeepButton({ found, add, busy, size = 18 }: { found: Found; add: () => void; busy: boolean; size?: number }) {
  const { title } = songOf(found)
  const row = rowOf(found)
  // Never disabled while it adds: the keyboard would lose its place.
  if (!row)
    return (
      <RoundButton label={tr('Add {title}', { title })} kind="plain" size="sm" aria-busy={busy} onClick={add}>
        <PlusCircle size={size} />
      </RoundButton>
    )
  return (
    <RoundButton label={tr('Add {title} to a playlist', { title })} title={tr('Already in your library')} kind="plain" size="sm" onClick={(e) => openMenu(e, addToItems(() => [row]))}>
      <CheckCircle size={size} weight="fill" className="text-ink-3" />
    </RoundButton>
  )
}

/**
 * A song of the results, 56 px, taller with larger text: a click plays it (two, by the setting; a tap on the phone), Enter too.
 * `sub`: its line instead of artist · album; `extra`: a button before the last one. The phone keeps the title its room: no sources, no time.
 */
export function SongRow({ found, onPlay, onPick, sub, extra, onAdded }: { found: Found; onPlay: () => void; onPick?: () => Promise<void>; sub?: string; extra?: ReactNode; onAdded?: (libraryId: number) => void }) {
  const { own, hit } = found
  const song = songOf(found)
  const row = rowOf(found)
  const phone = usePhone()
  const single = useSettings((s) => s.settings.clickToPlay === 'single') || phone
  const queued = row ?? remoteTrack(trackOf(hit!)).id
  const playing = usePlayer((s) => s.now?.trackId === queued)
  const { add, busy } = useAdd(hit, onAdded)
  const onRow = (e: React.MouseEvent) => !(e.target as HTMLElement).closest('button')
  return (
    <li
      data-result
      data-space-pauses
      tabIndex={-1}
      aria-label={`${song.title}, ${artistName(song.artist)}`}
      onContextMenu={onMenu(() => (own ? trackMenu(own) : hitMenu(hit!, add, busy, onPlay)))}
      onClick={(e) => single && onRow(e) && onPlay()}
      onDoubleClick={(e) => !single && onRow(e) && onPlay()}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && !e.repeat && onPlay()}
      className="group flex min-h-14 min-w-0 cursor-default items-center gap-3 rounded-md px-2 py-1 transition-colors hover:bg-raised focus-visible:-outline-offset-2"
    >
      <button aria-label={tr('Play {title}', { title: song.title })} title={tr('Play {title}', { title: song.title })} onClick={onPlay} className="relative shrink-0">
        <Cover title={song.album ?? song.title} art={trackArt({ ...song, id: row })} size={40} />
        <span aria-hidden className="absolute inset-0 grid place-items-center rounded-cover bg-black/45 text-white opacity-0 group-hover:opacity-100 phone:hidden">
          <Play weight="fill" size={16} />
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate" title={song.title}>
            {song.title}
          </span>
          {hit?.musicness === 'notMusic' && <span className="shrink-0 rounded-[3px] border border-line px-1.5 text-[0.6875rem] text-ink-3">{tr('NOT MUSIC?')}</span>}
        </p>
        <p className="truncate text-[0.8125rem] text-ink-2">{sub ?? [artistName(song.artist), song.album].filter(Boolean).join(' · ')}</p>
      </div>
      {playing && <PlayingMark />}
      <span className="flex items-center gap-1.5 text-ink-3 phone:hidden">
        {SOURCES.filter((source) => song.ids[source]).map((source) => (
          <SourceIcon key={source} source={source} size={13} brand />
        ))}
      </span>
      <span className="w-10 text-end text-[0.8125rem] text-ink-3 tabular-nums phone:hidden">{formatDuration(song.durationMs)}</span>
      {extra}
      {onPick ? <PickButton onPick={onPick} /> : <KeepButton found={found} add={add} busy={busy} />}
    </li>
  )
}
