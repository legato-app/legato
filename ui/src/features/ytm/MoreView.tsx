import { MusicNotes } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import type { HomeItem, YtmMore } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { remoteTrack } from '../player/store'
import { EndlessGrid } from '../search/EndlessGrid'
import { itemKey } from '../search/results'
import { NoAnswer } from './answer'
import { morePages } from './morePages'
import { YouTubeCard } from './YouTubeCard'
import { YouTubeShelf } from './YouTubeShelf'

const CARD_WIDTH = 200
/** How far from its end the page asks for its next one, in px. */
const NEAR_END = 600

function Grid({ scroller, items }: { scroller: HTMLElement; items: HomeItem[] }) {
  const songs = useMemo(() => items.flatMap(({ track }) => (track ? [remoteTrack(track)] : [])), [items])
  return (
    <div className="-mx-3">
      <EndlessGrid scroller={scroller} items={items} cardWidth={CARD_WIDTH} render={(item) => <YouTubeCard key={itemKey(item)} item={item} songs={songs} fill />} />
    </div>
  )
}

/** The page behind a shelf's "Show all", or a mood (view `ytmMore`): its shelves, or its only one as a grid, page after page. */
function Pages({ title, more }: { title: string; more: YtmMore }) {
  const [usePages] = useState(() => morePages(more))
  const { shelves, next, busy, error, read } = usePages()
  useEffect(() => void read(), [read])
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const items = shelves.length === 1 ? shelves[0].items : undefined
  const waiting = !shelves.length && next === undefined && !error
  const end = error ? (
    <NoAnswer error={error} retry={() => void read(true)} />
  ) : (
    next && (
      <div className="flex justify-center py-6">
        <Button variant="ghost" disabled={busy} onClick={() => void read()}>
          {busy ? tr('Loading') : tr('More')}
        </Button>
      </div>
    )
  )
  return (
    <>
      <PageHeader kicker={tr('From YouTube Music')} title={title} />
      {waiting ? (
        <LoadingMark kind="ytm" />
      ) : (
        <div ref={setScroller} onScroll={({ currentTarget: box }) => box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END && void read()} className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3 pb-8">
          <div className="flex flex-col gap-8">
            {items && scroller && <Grid scroller={scroller} items={items} />}
            {!items && shelves.map((shelf, at) => <YouTubeShelf key={at} shelf={shelf.title ? shelf : { ...shelf, title }} source={false} />)}
            {!shelves.length && !error && <EmptyState icon={MusicNotes} text={tr('YouTube Music shows nothing here for now.')} />}
            {end}
          </div>
        </div>
      )}
    </>
  )
}

export const MoreView = (props: { title: string; more: YtmMore }) => <Pages key={JSON.stringify(props.more)} {...props} />
