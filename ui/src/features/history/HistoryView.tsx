import { ClockCounterClockwise } from '@phosphor-icons/react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { tr, trn, dateLocale } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { useTextZoom } from '../../shared/textZoom'
import { LedChip } from '../../shared/ui/controls'
import { onMenu } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadFailed } from '../../shared/ui/LoadFailed'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { waitFailed } from '../../shared/loadTimes'
import { PageHeader } from '../../shared/ui/PageHeader'
import { navMenu, trackMenu } from '../menus'
import { playContext } from '../player/fromLabel'
import { FromLine } from '../player/FromTag'
import { PlayingMark } from '../player/PlayingMark'
import { usePlayer } from '../player/store'
import { AccountHistory } from '../ytm/AccountHistory'
import { historyRows, type HistoryRow } from './days'
import { answered, latestOnly, type Loaded, wantsOlder } from './loading'
import { ResetHistory } from './ResetHistory'

/** Plays asked for at a time. */
const PAGE = 200
const DAY_HEIGHT = 44
const PLAY_HEIGHT = 56

/** Legato's own history or, signed in, YouTube Music's (`youtube`): a chip for each. */
export function HistoryView({ youtube = false }: { youtube?: boolean }) {
  const signedIn = useStore((s) => s.status.youtube.connected)
  const go = useStore((s) => s.go)
  // Signed out with the account's open: the way back stays.
  const tabs = (signedIn || youtube) && (
    <div role="tablist" aria-label={tr('History')} className="flex shrink-0 items-center gap-2 pb-4.5">
      <LedChip on={!youtube} label="Legato" onClick={() => youtube && go({ name: 'history' })} />
      <LedChip on={youtube} label="YouTube Music" onClick={() => !youtube && go({ name: 'history', youtube: true })} />
    </div>
  )
  return youtube ? <AccountHistory tabs={tabs} /> : <OwnHistory tabs={tabs} />
}

/** What you listened to, newest first, day by day. All from this device's history, the one the mixes read. */
function OwnHistory({ tabs }: { tabs: ReactNode }) {
  const tracks = useStore((s) => s.tracks)
  const playlists = useStore((s) => s.playlists)
  const play = usePlayer((s) => s.playTracks)
  const playingId = usePlayer((s) => s.now?.trackId)
  const phone = usePhone()
  const single = useSettings((s) => s.settings.clickToPlay === 'single') || phone
  // Rows are laid out in px: they grow with a text made larger from outside, as the song lists' do.
  const zoom = useTextZoom()
  const [loaded, setLoaded] = useState<Loaded>({ plays: null, more: true, failed: null })
  const { plays, more, failed } = loaded
  const [ask] = useState(latestOnly)
  const paging = useRef(false)
  // Counts answers: a page dropped for a later request is asked for again if the end still shows.
  const [answers, setAnswers] = useState(0)

  const load = useCallback(
    (before: number | null) => {
      // One older page at a time; the newest page is asked again whenever something may have changed.
      if (before !== null && paging.current) return
      if (before !== null) paging.current = true
      const wanted = ask()
      const asked = before === null ? 'newest' : 'older'
      api
        .historyPage(before, PAGE)
        .then(
          (page) => {
            if (wanted()) setLoaded((was) => answered(was, asked, page, PAGE))
          },
          (e: unknown) => {
            if (!wanted()) return
            waitFailed('history')
            setLoaded((was) => answered(was, asked, null, PAGE))
            useStore.setState({ error: String(e) })
          },
        )
        .finally(() => {
          if (before !== null) paging.current = false
          setAnswers((n) => n + 1)
        })
    },
    [ask],
  )
  // A new play (the library read its stats again), or the window back: today may be another day by now.
  const stats = useStore((s) => s.stats)
  useEffect(() => load(null), [load, stats])
  useEffect(() => {
    const again = () => load(null)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [load])

  // The plays of songs still in the library, as rows, and the rows' songs: the list playing from a row goes through.
  // `plays` is a new list at every answer: the day names are worked out again with it.
  const { rows, songs } = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]))
    const rows = historyRows((plays ?? []).filter((p) => byId.has(p.trackId)), Date.now())
    return { rows, songs: rows.flatMap((row) => (row.kind === 'play' ? [byId.get(row.play.trackId) as LibraryTrack] : [])) }
  }, [plays, tracks])

  const scroller = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: (i) => Math.round(zoom * (rows[i].kind === 'day' ? DAY_HEIGHT : PLAY_HEIGHT)), getItemKey: (i) => keyOf(rows[i]), overscan: 10 })
  useEffect(() => virtual.measure(), [zoom, virtual])
  const visible = virtual.getVirtualItems()
  const atEnd = wantsOlder(loaded) && (visible.at(-1)?.index ?? 0) >= rows.length - 1
  const oldest = plays?.at(-1)?.startedAt ?? null
  useEffect(() => {
    if (atEnd) load(oldest)
  }, [atEnd, oldest, answers, load])

  const language = dateLocale()
  const dayName = (row: Extract<HistoryRow, { kind: 'day' }>) => {
    if (row.name) return row.name === 'today' ? tr('Today') : tr('Yesterday')
    const date = new Date(row.day)
    return date.toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
  }

  const header = (
    <>
      <PageHeader
        title={tr('History')}
        actions={!!plays?.length && <ResetHistory onDone={() => load(null)} />}
        onContextMenu={onMenu(() => navMenu({ name: 'history' }))}
      />
      {tabs}
    </>
  )
  // Nothing to show, and not because nothing was played (a first page of songs since removed counts too).
  if (!plays || (!rows.length && failed === 'older'))
    return (
      <>
        {header}
        {failed ? <LoadFailed onRetry={() => (setLoaded((was) => ({ ...was, failed: null })), load(null))} /> : <LoadingMark kind="history" />}
      </>
    )
  return (
    <>
      {header}
      {!rows.length && !more && <EmptyState icon={ClockCounterClockwise} text={tr('Nothing played yet. What you listen to shows up here.')} />}
      <div ref={scroller} className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-8">
        <div role="list" className="relative" style={{ height: virtual.getTotalSize() }}>
          {visible.map((item) => {
            const row = rows[item.index]
            const place = { height: item.size, transform: `translateY(${item.start}px)` }
            if (row.kind === 'day')
              return (
                <h2 key={item.key} className="kicker group-title absolute inset-x-0 flex items-end px-2 pb-2" style={place}>
                  {dayName(row)}
                </h2>
              )
            const song = songs[row.index]
            const start = () => play(songs, row.index)
            const context = playContext(row.play, playlists, { songs: tr('Songs'), dj: tr('Auto-DJ') })
            return (
              <div key={item.key} role="listitem" className="absolute inset-x-0" style={place}>
                <button
                  type="button"
                  onClick={(e) => (single || e.detail === 0) && start()}
                  onDoubleClick={() => !single && start()}
                  onContextMenu={onMenu(() => trackMenu(song, { list: songs, index: row.index }))}
                  className="flex h-full w-full items-center gap-3.5 rounded-md px-2 text-start hover:bg-raised"
                >
                  <Cover title={song.album ?? song.title} art={trackArt(song)} size={40} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{song.title}</span>
                    <span className="truncate text-[0.8125rem] text-ink-2">{artistName(song.artist)}</span>
                  </span>
                  {context && <FromLine as="span" {...context} className="max-w-[35%] shrink phone:hidden" />}
                  {song.id === playingId && <PlayingMark />}
                  {row.count > 1 && <span className="shrink-0 text-xs text-ink-3">{trn(row.count, 'Played {n} time', 'Played {n} times')}</span>}
                  {row.skipped && <span className="shrink-0 text-xs text-ink-3">{tr('Skipped')}</span>}
                  <time className="shrink-0 text-xs text-ink-3 tabular-nums" dateTime={new Date(row.play.startedAt * 1000).toISOString()}>
                    {new Date(row.play.startedAt * 1000).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

/** Stable across pages: a day by its date, a play by when it started and its song. */
const keyOf = (row: HistoryRow) => (row.kind === 'day' ? `day-${row.day}` : `${row.play.startedAt}-${row.play.trackId}-${row.index}`)
