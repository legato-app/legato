import { ArrowDown, ArrowUp } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../../app/store'
import { api, type Play } from '../../shared/api'
import { artistName } from '../../shared/artistName'
import { trackArt } from '../../shared/art'
import { locale, tr, trn } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { primaryArtist } from '../library/filter'
import { trackMenu, tracksMenu } from '../menus'
import { usePlayer } from '../player/store'
import { weekOf } from './week'

/** "2 hr 05 min", "40 min". */
const hours = (ms: number) => {
  const min = Math.round(ms / 60_000)
  return min >= 60 ? tr('{h} hr {m} min', { h: Math.floor(min / 60), m: String(min % 60).padStart(2, '0') }) : tr('{m} min', { m: min })
}

/** Your week on Home: the plays it needs, read as it shows. */
export function HomeWeek() {
  const [plays, setPlays] = useState<Play[]>()
  useEffect(() => {
    let live = true
    api.recentPlays(Math.floor(Date.now() / 1000) - 14 * 86_400).then(
      (p) => live && setPlays(p),
      () => live && setPlays([]),
    )
    return () => {
      live = false
    }
  }, [])
  if (!plays) return <span className="h-36 animate-pulse rounded-lg bg-raised" aria-busy />
  return <YourWeek plays={plays} />
}

/** The last 7 days of `plays` (14 at least, for the week before): time heard, per day, your top artist and song. Local only. */
export function YourWeek({ plays }: { plays: Play[] }) {
  const tracks = useStore((s) => s.tracks)
  const go = useStore((s) => s.go)
  const week = useMemo(() => weekOf(plays, tracks), [plays, tracks])
  if (!week.total) return <p className="text-sm text-ink-2">{tr('Nothing played in the last 7 days. Your listening time shows up here.')}</p>
  const max = Math.max(...week.days)
  const diff = week.total - week.before
  const narrow = new Intl.DateTimeFormat(locale(), { weekday: 'narrow' })
  const long = new Intl.DateTimeFormat(locale(), { weekday: 'long' })
  const { topArtist, topSong } = week
  const same = Math.abs(diff) < 60_000
  const tile = 'flex min-w-0 items-center gap-3 rounded-md border border-line-soft p-3 text-start transition-colors hover:bg-raised'
  // Three blocks centred on one line (user's request 2026-10-23): time, days, then top artist and song share the rest.
  return (
    <div className="flex flex-wrap items-center gap-x-10 gap-y-5 rounded-lg border border-line bg-panel p-5 group-data-[flow=on]/home:bg-panel/55">
      <div className="flex flex-col gap-2">
        <span className="text-[2rem] leading-none font-bold tracking-[-0.01em]">{hours(week.total)}</span>
        {/* Grey either way: sky blue only marks playback (docs/design.md). */}
        <span className="flex w-fit items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs font-medium text-ink-2">
          {!same && (diff > 0 ? <ArrowUp size={11} weight="bold" /> : <ArrowDown size={11} weight="bold" />)}
          {same ? tr('Same as last week') : diff > 0 ? tr('{time} more than last week', { time: hours(diff) }) : tr('{time} less than last week', { time: hours(-diff) })}
        </span>
        <span className="text-xs text-ink-3">{tr('About {time} a day', { time: hours(week.total / 7) })}</span>
      </div>
      <ul className="flex h-24 items-end gap-2" aria-label={tr('Time heard per day')}>
        {week.days.map((ms, i) => (
          <li key={i} title={`${long.format(week.starts[i])} · ${hours(ms)}`} className="group flex h-full flex-col items-center justify-end gap-1.5">
            <span className={`w-7 rounded-md transition-colors ${i === 6 ? 'bg-ink' : 'bg-line group-hover:bg-ink-3'}`} style={{ height: Math.max(ms ? 4 : 2, Math.round((ms / max) * 72)) }} />
            <span className={`text-[0.625rem] uppercase ${i === 6 ? 'font-semibold text-ink' : 'text-ink-3'}`}>{narrow.format(week.starts[i])}</span>
          </li>
        ))}
      </ul>
      <div className="grid min-w-0 flex-1 basis-72 grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-2">
        {topArtist && (
          <button onClick={() => go({ name: 'artist', artist: topArtist.name })} onContextMenu={onMenu(() => tracksMenu(tracks.filter((t) => primaryArtist(t.artist) === topArtist.name), [{ id: 'goToArtist', label: tr('Go to artist'), onSelect: () => go({ name: 'artist', artist: topArtist.name }) }, '-']))} className={tile}>
            <Cover artist title={topArtist.name} art={trackArt(topArtist.cover)} size={48} className="rounded-full!" />
            <span className="flex min-w-0 flex-col">
              <span className="text-[0.6875rem] text-ink-3">{tr('Top artist')}</span>
              <span className="truncate text-sm font-semibold">{topArtist.name}</span>
              <span className="text-xs text-ink-2">{hours(topArtist.ms)}</span>
            </span>
          </button>
        )}
        {topSong && (
          <button onClick={() => usePlayer.getState().playTracks([topSong.track], 0)} onContextMenu={onMenu(() => trackMenu(topSong.track))} className={tile}>
            <Cover title={topSong.track.album ?? topSong.track.title} art={trackArt(topSong.track)} size={48} />
            <span className="flex min-w-0 flex-col">
              <span className="text-[0.6875rem] text-ink-3">{tr('Top song')}</span>
              <span className="truncate text-sm font-semibold">{topSong.track.title}</span>
              <span className="truncate text-xs text-ink-2">
                {artistName(topSong.track.artist)} · {trn(topSong.plays, '{n} play', '{n} plays')}
              </span>
            </span>
          </button>
        )}
      </div>
    </div>
  )
}
