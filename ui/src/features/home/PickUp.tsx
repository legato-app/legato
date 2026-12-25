import { Pause, Play } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, playlistKey, type LibraryPlaylist } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { formatCount, formatDuration } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { onMenu } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { musicOnly, sortTracks, withoutExplicit } from '../library/filter'
import { PlaylistCover } from '../library/PlaylistCover'
import { playlistMenu, trackMenu, tracksMenu } from '../menus'
import { useCoverTint } from '../player/coverTint'
import { FROM_PLAYLIST } from '../player/fromLabel'
import { load as loadPoints } from '../player/resumeLong'
import { playLastSession, restore } from '../player/session'
import { canPlay, usePlayer } from '../player/store'
import { hours } from '../stats/stats'
import { leftInSession, leftOff, type LeftOff, type Loaded } from './leftOff'

const DAYS = 14

/** A playlist's songs as its page lists them: hidden ones out, in the sort picked there. */
function shownSongs(playlist: LibraryPlaylist) {
  const { tracks, orders, playlistSort, stats, seed } = useStore.getState()
  const byId = new Map(tracks.map((track) => [track.id, track]))
  const songs = withoutExplicit((orders[playlist.id] ?? []).flatMap((id) => byId.get(id) ?? []), useSettings.getState().settings.hideExplicit)
  return sortTracks(playlist.custom ? songs : musicOnly(songs).kept, playlistSort, { stats, seed, positional: true, newestFirst: playlist.newestFirst })
}

async function find(): Promise<LeftOff | null> {
  const { settings } = useSettings.getState()
  const player = usePlayer.getState()
  let loaded: Loaded = { playlistId: player.fromKind === FROM_PLAYLIST ? player.fromId : undefined, songId: player.now?.trackId }
  if (!player.now) {
    const queue = restore(await api.loadSession().catch(() => null), useStore.getState().tracks)?.queue
    const session = queue && leftInSession(queue)
    // Settings › Resume playback on launch puts it in the player by itself; off, this is the way back to it.
    if (session && !settings.resume) return session
    loaded = { playlistId: session?.playlistId, songId: queue?.list[queue.index].id }
  }
  const plays = await api.recentPlays(Math.floor(Date.now() / 1000) - DAYS * 86_400)
  const { tracks, playlists } = useStore.getState()
  const shown = playlists.filter((playlist) => !settings.hiddenPlaylists.includes(playlistKey(playlist)))
  return leftOff(plays, { tracks, playlists: shown, songsOf: shownSongs, points: loadPoints(), canPlay }, loaded)
}

/**
 * What was left half-way, looked up once as Home opens: the page doesn't move while one is on it. Undefined: being read
 * (local, a few ms).
 */
export function useLeftOff(): LeftOff | null | undefined {
  const [left, setLeft] = useState<LeftOff | null>()
  useEffect(() => {
    let live = true
    find().then(
      (found) => live && setLeft(found),
      () => live && setLeft(null),
    )
    return () => {
      live = false
    }
  }, [])
  // Deleted while Home is open. The saved session keeps its songs whatever became of its playlist.
  const gone = useStore((s) => !left?.saved && left?.playlistId !== undefined && !s.playlists.some((playlist) => playlist.id === left.playlistId))
  return gone ? null : left
}

const FRAME = 'flex min-w-0 items-center gap-5 rounded-lg border border-line-soft p-4 phone:gap-4 phone:p-3 @3xl:row-span-4'

/** Its place, held while it is read. */
export const PickUpWait = () => <span aria-hidden className={`${FRAME} h-50.5 animate-pulse bg-raised phone:h-45 @3xl:h-auto`} />

/**
 * The one large tile of Home: what was left half-way, from the song and the place it stopped at. Played, it follows the
 * player until Home is opened again.
 */
export function PickUp({ left }: { left: LeftOff }) {
  const phone = usePhone()
  const go = useStore((s) => s.go)
  const playlist = useStore((s) => s.playlists.find((one) => one.id === left.playlistId))
  const shuffle = usePlayer((s) => s.shuffle)
  // In the player now: this list, or this song on its own.
  const current = usePlayer((s) => {
    const same = left.playlistId !== undefined ? s.fromKind === FROM_PLAYLIST && s.fromId === left.playlistId : s.now?.trackId === left.songs[left.at].id
    return same ? s.now?.trackId : undefined
  })
  const playing = usePlayer((s) => current !== undefined && s.playing)
  const on = left.songs.findIndex((song) => song.id === current)
  const at = on < 0 ? left.at : on
  const song = left.songs[at]
  const title = playlist?.name ?? left.name ?? song.title
  const alone = !playlist && !left.name
  const tint = useCoverTint(trackArt(alone || !playlist ? song : left.songs[0])[0])
  const size = phone ? 104 : 168
  const cover = playlist ? <PlaylistCover p={playlist} size={size} big /> : <Cover title={song.album ?? song.title} art={trackArt(song)} size={size} eager />
  const open = playlist && (() => go({ name: 'playlist', id: playlist.id }))
  const play = () => {
    if (current !== undefined) return usePlayer.getState().toggle()
    if (left.saved) return void playLastSession()
    const source = playlist && { from: playlist.name, fromKind: FROM_PLAYLIST, fromId: playlist.id }
    usePlayer.getState().playTracks(left.songs, left.at, undefined, undefined, { ms: left.ms, source })
  }
  const rest = left.songs.slice(at)
  const restMs = rest.reduce((ms, one) => ms + (one.durationMs ?? 0), 0)
  // Shuffled, the songs before this one may come too: no count, no place in the list.
  const counted = left.saved || !shuffle
  const facts = alone
    ? [artistName(song.artist), song.durationMs && tr('{time} left', { time: formatDuration(song.durationMs - left.ms) })]
    : [current === undefined ? tr('Stopped at {title}', { title: song.title }) : song.title, counted && [rest.length > 1 && trn(rest.length - 1, '{n} song left', '{n} songs left'), restMs > 0 && hours(restMs)].filter(Boolean).join(', ')]
  const [first, second] = facts
  const share = alone ? (song.durationMs ? left.ms / song.durationMs : 0) : at / left.songs.length
  const menu = () => (playlist ? playlistMenu(playlist) : alone ? trackMenu(song) : tracksMenu(left.songs))
  return (
    <section onContextMenu={onMenu(menu)} style={tint} aria-label={tr('Pick up where you left off')} className={`${FRAME} bg-bg transition-colors duration-500`}>
      {open ? (
        // The name beside it is the same way in: one stop for the keyboard.
        <button onClick={open} tabIndex={-1} aria-hidden className="shrink-0">
          {cover}
        </button>
      ) : (
        <span className="shrink-0">{cover}</span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 self-stretch py-1 phone:py-0">
        <p className="text-xs font-medium text-ink-2">{tr('Pick up where you left off')}</p>
        <h2 className="line-clamp-2 text-[2rem] leading-[1.125] font-black tracking-[-0.015em] break-words phone:text-xl phone:leading-[1.2]">
          {open ? (
            <button onClick={open} className="inline text-start hover:underline">
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
        <p className="flex flex-wrap gap-x-1 text-[0.8125rem] text-ink-2">
          <span className="flex max-w-full min-w-0 gap-1">
            <span className="truncate">{first}</span>
            {second && <span>·</span>}
          </span>
          {second && <span>{second}</span>}
        </p>
        <div className="mt-auto flex items-center gap-4 pe-1">
          <RoundButton label={playing ? tr('Pause') : tr('Play {title}', { title })} kind="primary" size="lg" onClick={play}>
            {playing ? <Pause weight="fill" size={18} /> : <Play weight="fill" size={18} />}
          </RoundButton>
          {(alone || counted) && (
            <>
              <span aria-hidden className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-line">
                <span className="block h-full rounded-full bg-ink" style={{ width: `${share * 100}%` }} />
              </span>
              <span className="text-xs text-ink-2 tabular-nums">{alone ? `${formatDuration(left.ms)} / ${formatDuration(song.durationMs)}` : `${formatCount(at + 1)} / ${formatCount(left.songs.length)}`}</span>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
