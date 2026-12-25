import { ChartBar, Play } from '@phosphor-icons/react'
import { artistName } from '../../shared/artistName'
import { useShallow } from 'zustand/react/shallow'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Play as Listen } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { formatCount } from '../../shared/format'
import { tr, trn, dateLocale } from '../../shared/i18n/i18n'
import { usePhone } from '../../shared/phone'
import { onMenu } from '../../shared/ui/ContextMenu'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadFailed } from '../../shared/ui/LoadFailed'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { waitFailed } from '../../shared/loadTimes'
import { Segmented } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Section } from '../../shared/ui/Section'
import { YourWeek } from '../home/YourWeek'
import { trackMenu, tracksMenu } from '../menus'
import { usePlayer } from '../player/store'
import { markRecapSeen } from './HomeRecap'
import type { RecapSpan } from './recap'
import { RecapBanner } from './RecapBanner'
import { hours, statsOf, weekdayName, type Period } from './stats'

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line bg-raised px-4 py-3.5">
      <span className="text-xs text-ink-2">{label}</span>
      <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums">{value}</span>
      {sub && <span className="text-xs text-ink-3">{sub}</span>}
    </div>
  )
}

/** Vertical bars, one per value; labels under some of them. `current`: the one still running, in ink as Home's today. */
function Bars({ values, labels, tips, current }: { values: number[]; labels: (string | null)[]; tips: string[]; current?: number }) {
  const max = Math.max(1, ...values)
  return (
    // A time axis: left to right in every language.
    <div dir="ltr" className="flex flex-col gap-1.5">
      <div className="flex h-28 items-end gap-[3px]">
        {values.map((v, i) => (
          <span key={i} title={tips[i]} className={`min-w-0 flex-1 rounded-t-sm transition-[height,background-color] ${i === current ? 'bg-ink' : 'bg-ink-4 hover:bg-ink'}`} style={{ height: `${Math.max(v ? 4 : 1, (v / max) * 100)}%`, opacity: v ? 1 : 0.25 }} />
        ))}
      </div>
      <div className="flex gap-[3px] text-[0.6875rem] text-ink-3">
        {labels.map((l, i) => (
          <span key={i} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">
            {l ?? ''}
          </span>
        ))}
      </div>
    </div>
  )
}

// Its own chunk: opened from the banner.
const RecapStory = lazy(() => import('./RecapStory'))

/** Your listening in numbers: time, top songs / artists / albums, when you listen, streaks. All from this PC's history. */
export function StatsView() {
  const { tracks, go } = useStore(useShallow(({ tracks, go }) => ({ tracks, go })))
  const play = usePlayer((s) => s.playTracks)
  const [period, setPeriod] = useState<Period>('4w')
  const phone = usePhone()
  const single = useSettings((s) => s.settings.clickToPlay === 'single') || phone
  const [history, setHistory] = useState<Listen[] | null>(null)
  const [failed, setFailed] = useState(false)
  // The span whose story is on screen.
  const [story, setStory] = useState<RecapSpan | null>(() => {
    const { view } = useStore.getState()
    return view.name === 'stats' ? (view.recap ?? null) : null
  })
  const closeStory = useCallback(() => setStory(null), [])
  // Asked once: Back to Stats later opens no story.
  useEffect(() => {
    const { view } = useStore.getState()
    if (view.name === 'stats' && view.recap) useStore.setState({ view: { name: 'stats' } })
  }, [])
  // Seen here, not offered on Home.
  const playRecap = (span: RecapSpan) => {
    markRecapSeen(span)
    setStory(span)
  }
  const load = useCallback(() => {
    setFailed(false)
    api.playHistory(0).then(setHistory, () => (waitFailed('stats'), setFailed(true)))
  }, [])
  useEffect(load, [load])
  const s = useMemo(() => history && statsOf(history, tracks, period), [history, tracks, period])
  const lang = dateLocale()
  // One letter under a bar: some languages have no shorter name than the whole word (Arabic).
  const [weekdays, letters] = useMemo(() => (['long', 'narrow'] as const).map((width) => Array.from({ length: 7 }, (_, i) => weekdayName(i, lang, width))), [lang])
  const bucket = (t: number) => new Date(t).toLocaleDateString(lang, period === 'year' || period === 'all' ? { month: 'short', year: period === 'all' ? '2-digit' : undefined } : { day: 'numeric', month: 'short' })

  // Over the whole window; Stats stays under it.
  const storyShown = story && history && (
    <Suspense fallback={null}>
      <RecapStory history={history} tracks={tracks} span={story} onClose={closeStory} />
    </Suspense>
  )
  const page = (body: ReactNode) => (
    <div className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-8">
      {storyShown}
      <PageHeader
        title={tr('Your stats')}
        actions={<Segmented label={tr('Period')} value={period} onChange={setPeriod} options={[{ value: '4w', label: tr('4 weeks') }, { value: '6m', label: tr('6 months') }, { value: 'year', label: tr('This year') }, { value: 'all', label: tr('All time') }]} />}
      />
      {history && <RecapBanner history={history} tracks={tracks} onPlay={playRecap} />}
      {/* Whatever the period picked: a week can start in the year before. */}
      {!!history?.length && (
        <Section className="pt-4 pb-4" title={tr('Your week')}>
          <YourWeek plays={history} />
        </Section>
      )}
      {body}
    </div>
  )
  if (failed) return page(<LoadFailed onRetry={load} />)
  if (!s) return page(<LoadingMark kind="stats" />)
  if (!s.ms) return page(<EmptyState icon={ChartBar} text={tr('Nothing played in this period yet. Your stats fill up as you listen.')} />)
  const songs = s.topSongs.map((r) => r.item)
  const every = Math.ceil(s.timeline.starts.length / 8)
  return page(
    <div className="@container flex flex-col gap-8 pt-4">
      {/* Five on a line, else two over three: never a hole. The phone: two by two, the time listened across. */}
      <div className="grid grid-cols-6 gap-3 *:col-span-2 *:nth-[-n+2]:col-span-3 @3xl:grid-cols-5 @3xl:*:col-span-1! phone:grid-cols-2 phone:*:col-span-1! phone:*:first:col-span-2!">
        <Tile label={tr('Time listened')} value={hours(s.ms)} />
        <Tile label={tr('Listens')} value={formatCount(s.listens)} />
        <Tile label={tr('Songs')} value={formatCount(s.songs)} />
        <Tile label={tr('Artists')} value={formatCount(s.artists)} sub={s.newArtists ? trn(s.newArtists, '{n} new', '{n} new') : undefined} />
        <Tile label={tr('Days in a row')} value={formatCount(s.streak)} sub={tr('Best: {n}', { n: formatCount(s.bestStreak) })} />
      </div>

      {/* Skips only: time, but nothing to rank. */}
      <div className={`grid gap-8 lg:grid-cols-2 ${s.topSongs.length ? '' : 'hidden'}`}>
        <Section className="min-w-0" title={tr('Top songs')}>
          <ol className="flex flex-col">
            {/* relative: the hidden play button (sr-only) counts in its row, else the page gets a second, empty scroll. */}
            {s.topSongs.map((r, i) => (
              <li key={r.item.id} onContextMenu={onMenu(() => trackMenu(r.item, { list: songs, index: i }))} onClick={() => single && play(songs, i)} onDoubleClick={() => !single && play(songs, i)} className="group relative flex min-h-13 items-center gap-3.5 rounded-md px-2 hover:bg-raised">
                <span className="w-5 shrink-0 text-end text-xs text-ink-3 tabular-nums">
                  <span className="group-focus-within:hidden group-hover:hidden">{i + 1}</span>
                  <button aria-label={tr('Play {title}', { title: r.item.title })} onClick={(e) => (e.stopPropagation(), play(songs, i))} className="sr-only text-ink group-hover:not-sr-only focus:not-sr-only">
                    <Play size={13} weight="fill" />
                  </button>
                </span>
                <Cover title={r.item.album ?? r.item.title} art={trackArt(r.item)} size={40} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[0.8125rem] font-semibold">{r.item.title}</span>
                  <span className="truncate text-xs text-ink-2">{artistName(r.item.artist)}</span>
                </span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">{trn(r.listens, '{n} play', '{n} plays')}</span>
              </li>
            ))}
          </ol>
        </Section>
        <Section className="min-w-0" title={tr('Top artists')}>
          <ol className="flex flex-col">
            {s.topArtists.map((r, i) => (
              <li key={r.item.name}>
                <button onClick={() => go({ name: 'artist', artist: r.item.name })} className="flex min-h-13 w-full items-center gap-3.5 rounded-md px-2 text-start hover:bg-raised">
                  <span className="w-5 shrink-0 text-end text-xs text-ink-3 tabular-nums">{i + 1}</span>
                  <Cover title={r.item.name} art={trackArt(r.item.cover)} size={40} className="rounded-full!" />
                  <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-semibold">{r.item.name}</span>
                  <span className="shrink-0 text-xs text-ink-3 tabular-nums">{hours(r.ms)}</span>
                </button>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      {s.topAlbums.length > 0 && (
        <Section title={tr('Top albums')}>
          <ul className="flex gap-5 overflow-x-auto pb-2">
            {s.topAlbums.map((r) => {
              const own = tracks.filter((t) => t.album === r.item.album)
              return (
                <li key={`${r.item.album}\u0000${r.item.artist}`} onContextMenu={onMenu(() => tracksMenu(own))} className="w-37.5 shrink-0">
                  <button onClick={() => go({ name: 'album', album: r.item.album, artist: r.item.artist })} className="group flex w-full flex-col gap-2 text-start">
                    <Cover title={r.item.album} art={trackArt(r.item.cover)} size={150} className="lift" />
                    <span className="truncate text-[0.8125rem] font-semibold group-hover:underline">{r.item.album}</span>
                    <span className="-mt-1.5 truncate text-xs text-ink-2">
                      {artistName(r.item.artist)} · {trn(r.listens, '{n} play', '{n} plays')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </Section>
      )}

      <Section title={tr('Over time')}>
        <Bars values={s.timeline.ms} labels={s.timeline.starts.map((t, i) => (i % every ? null : bucket(t)))} tips={s.timeline.starts.map((t, i) => `${bucket(t)}: ${hours(s.timeline.ms[i])}`)} current={s.timeline.starts.length - 1} />
      </Section>

      <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
        <Section className="min-w-0" title={tr('Time of day')}>
          <Bars values={s.byHour} labels={s.byHour.map((_, h) => (h % 3 ? null : `${h}h`))} tips={s.byHour.map((ms, h) => `${h}h: ${hours(ms)}`)} />
        </Section>
        <Section className="min-w-0" title={tr('Day of the week')}>
          <Bars values={s.byWeekday} labels={letters} tips={s.byWeekday.map((ms, d) => `${weekdays[d]}: ${hours(ms)}`)} />
        </Section>
      </div>
    </div>
  )
}
