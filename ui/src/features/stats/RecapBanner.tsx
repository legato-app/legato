import { CaretDown, Hourglass, Play, X } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import type { LibraryTrack, Play as Listen } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { Led, RoundButton } from '../../shared/ui/controls'
import { CoverStrips } from '../../shared/ui/CoverStrips'
import { recapMenu } from '../menus'
import { spanRange, type RecapSpan } from './recap'
import { periodEntries, RECAP_LEDS, RECAP_MIN_MINUTES, recapOffer } from './recapOffer'
import { spanLabel } from './recapCards'
import { hours, statsOf } from './stats'

const BANNER = 'flex shrink-0 flex-wrap items-center gap-4 rounded-xl border border-line bg-raised p-4'
const WORDS = 'flex min-w-0 flex-1 flex-col gap-1'
// The picture and the words wrap away from the buttons together, never from each other.
const LEAD = 'flex min-w-0 flex-1 basis-72 items-center gap-4'
const TITLE = 'text-base font-bold tracking-[-0.01em]'
const LINE = 'text-[0.8125rem] text-ink-2'

interface Props {
  history: Listen[]
  tracks: LibraryTrack[]
  onPlay: (span: RecapSpan) => void
}

/** A recap to play, its period picked here (never inside the story). `onDismiss`: Home's card, which can be put away. */
export function RecapReady({ history, tracks, onPlay, spans, onDismiss }: Props & { spans: RecapSpan[]; onDismiss?: () => void }) {
  const [picked, setPicked] = useState(spans[0])
  const stats = useMemo(() => {
    const [from, to] = spanRange(picked)
    return statsOf(history, tracks, 'all', new Date(to - 1), [from, to])
  }, [history, tracks, picked])
  const covers = stats.topSongs.slice(0, 6).map((song) => trackArt(song.item))
  // One period: nothing to pick.
  const choice = spans.length > 1
  const periods = () => (choice ? periodEntries(spans, picked, setPicked) : [])
  const play = () => onPlay(picked)
  return (
    <section className={BANNER} onContextMenu={onMenu(() => [...recapMenu(play, periods()), ...(onDismiss ? [{ label: tr('Dismiss'), icon: <X size={16} />, onSelect: onDismiss }] : [])])}>
      <div className={LEAD}>
        {covers.length > 0 && <CoverStrips arts={covers} size={72} />}
        <div className={WORDS}>
          <h2 className={TITLE}>{tr('Your {span} in music is ready', { span: spanLabel(picked) })}</h2>
          <p className={LINE}>{tr('{time}, {artists}, one story. Made on this device.', { time: hours(stats.ms), artists: trn(stats.artists, '{n} artist', '{n} artists') })}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 phone:w-full">
        {choice && (
          <Button variant="ghost" aria-haspopup="menu" title={tr('Period')} onClick={(e) => openMenu(e, periods(), { place: 'below' })}>
            {spanLabel(picked)}
            <CaretDown size={12} />
          </Button>
        )}
        <Button className="phone:flex-1" onClick={play}>
          <Play size={13} weight="fill" />
          {tr('Play recap')}
        </Button>
        {onDismiss && (
          <RoundButton label={tr('Dismiss')} kind="plain" size="sm" onClick={onDismiss}>
            <X size={16} />
          </RoundButton>
        )}
      </div>
    </section>
  )
}

/** Not an hour of music yet: how far this month is. Nothing to press. */
function Soon({ minutes, lit }: { minutes: number; lit: number }) {
  return (
    <section className={BANNER}>
      <div className={LEAD}>
        <Hourglass size={24} className="shrink-0 text-ink-3" />
        <div className={WORDS}>
          <h2 className={TITLE}>{tr('Your recap starts after an hour of music')}</h2>
          <p className={LINE}>{tr('{n} min so far this month. It will be here when you get there.', { n: minutes })}</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span aria-hidden className="flex gap-1">
          {Array.from({ length: RECAP_LEDS }, (_, led) => (
            <Led key={led} on={led < lit} />
          ))}
        </span>
        <span className="text-xs text-ink-3 tabular-nums">{tr('{n} / {total} min', { n: minutes, total: RECAP_MIN_MINUTES })}</span>
      </div>
    </section>
  )
}

/** Stats' way into the recap story. */
export function RecapBanner(props: Props) {
  const offer = useMemo(() => recapOffer(props.history, props.tracks), [props.history, props.tracks])
  if (offer.state === 'none') return null
  if (offer.state === 'soon') return <Soon minutes={offer.minutes} lit={offer.lit} />
  return <RecapReady {...props} spans={offer.spans} />
}
