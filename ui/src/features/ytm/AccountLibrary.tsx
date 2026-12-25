import { BookmarkSimple, SignIn } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type HomeItem, type YtmLibraryPage, type YtmLibraryPart } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { LedChip } from '../../shared/ui/controls'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { EndlessGrid } from '../search/EndlessGrid'
import { NoAnswer, useAnswer } from './answer'
import { YouTubeCard } from './YouTubeCard'

// Uploads: read by Rust, no chip before one has been heard playing in YouTube's player.
const PARTS: { part: YtmLibraryPart; label: string }[] = [
  { part: 'albums', label: msg('Albums') },
  { part: 'artists', label: msg('Artists') },
]

const CARD_WIDTH = 200

const keyOf = ({ title, list, channel }: HomeItem) => channel ?? (list?.type === 'browse' ? list.id : title)

/** What came after the first page, once per card: the account may have changed between two pages. */
export function joined(pages: YtmLibraryPage[]): HomeItem[] {
  return [...new Map(pages.flatMap((page) => page.items).map((item) => [keyOf(item), item])).values()]
}

/** One part, page after page as its end comes near. A page that fails is said once, and asked again only by its button. */
function Saved({ part }: { part: YtmLibraryPart }) {
  const { answer: first, error, retry } = useAnswer(part, () => api.ytmLibrary(part))
  const [rest, setRest] = useState<YtmLibraryPage[]>([])
  const [failed, setFailed] = useState(false)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const items = useMemo(() => joined(first ? [first, ...rest] : []), [first, rest])
  const next = (rest.at(-1) ?? first)?.next
  useEffect(() => {
    if (!next || failed || !scroller || !end.current) return
    let live = true
    const near = new IntersectionObserver(
      ([seen]) => {
        if (!seen.isIntersecting) return
        near.disconnect()
        api.ytmLibrary(part, next).then(
          (page) => live && setRest((pages) => [...pages, page]),
          (e) => live && (setFailed(true), notifyError(e)),
        )
      },
      { root: scroller, rootMargin: '400px' },
    )
    near.observe(end.current)
    return () => {
      live = false
      near.disconnect()
    }
  }, [part, next, failed, scroller])
  if (error) return <NoAnswer error={error} retry={retry} />
  if (!first) return <LoadingMark kind="ytm" />
  if (!items.length && !next) return <EmptyState icon={BookmarkSimple} title={tr('Nothing saved yet')} />
  return (
    <div ref={setScroller} className="-mx-3 min-h-0 flex-1 overflow-y-auto pb-6">
      <div>
        {scroller && <EndlessGrid scroller={scroller} items={items} cardWidth={CARD_WIDTH} render={(item) => <YouTubeCard key={keyOf(item)} item={item} fill />} />}
        {next && (
          <div ref={end} className="flex min-h-14 items-center justify-center">
            {failed ? (
              <Button variant="ghost" onClick={() => setFailed(false)}>
                {tr('Try again')}
              </Button>
            ) : (
              <LoadingMark kind="ytm" />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** What the account saved on YouTube Music (view `ytmLibrary`), opened on `part`: albums by default. Shown live, never copied into the library. */
export function AccountLibrary({ part = 'albums' }: { part?: YtmLibraryPart }) {
  const go = useStore((s) => s.go)
  const signedIn = useStore((s) => s.status.youtube.connected)
  return (
    <>
      <PageHeader title={tr('Saved on YouTube Music')} />
      {signedIn ? (
        <>
          <div role="tablist" aria-label={tr('Saved on YouTube Music')} className="flex items-center gap-2 pb-4.5">
            {PARTS.map(({ part: other, label }) => (
              <LedChip key={other} on={other === part} label={tr(label)} onClick={() => other !== part && go({ name: 'ytmLibrary', part: other })} />
            ))}
          </div>
          <Saved key={part} part={part} />
        </>
      ) : (
        <EmptyState icon={SignIn} title={tr('Sign in to YouTube Music')}>
          <Button onClick={() => go({ name: 'settings', section: 'sources' })}>{tr('Sign in')}</Button>
        </EmptyState>
      )}
    </>
  )
}
