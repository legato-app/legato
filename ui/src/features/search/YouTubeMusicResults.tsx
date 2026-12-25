import { useStore } from '../../app/store'
import type { HomeItem, YtmCorrected } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { CardRow, Section } from '../../shared/ui/Section'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { NoAnswer } from '../ytm/answer'
import { YouTubeCard } from '../ytm/YouTubeCard'
import { itemKey, type Kind } from './results'
import { readMore, useSearchPage } from './searchPage'

/** A few of one kind, after everything of the library's. */
export function YouTubeMusicRow({ title, items, onAll }: { title: string; items: HomeItem[]; onAll: () => void }) {
  if (!items.length) return null
  const sub = (
    <>
      <SourceIcon source="youtube" size={12} /> {tr('From YouTube Music')}
    </>
  )
  return (
    <Section title={title} sub={sub} onAll={onAll}>
      <CardRow>
        {items.map((item) => (
          <YouTubeCard key={itemKey(item)} item={item} />
        ))}
      </CardRow>
    </Section>
  )
}

/** YouTube Music read the words another way: a press searches for them. */
export function Correction({ corrected: { query, applied } }: { corrected: YtmCorrected }) {
  return (
    <Button variant="link" className="min-w-0" onClick={() => useStore.getState().searchFor(query)}>
      <span className="truncate">{applied ? tr('Showing results for “{q}”', { q: query }) : tr('Did you mean “{q}”?', { q: query })}</span>
    </Button>
  )
}

/** The end of a kind's list: the next page on its way, why it failed, or a button for it (nothing left to scroll). `none`: nothing above. */
export function KindEnd({ kind, none }: { kind: Exclude<Kind, 'all'>; none: boolean }) {
  const list = useSearchPage((s) => s.youtubeMusic?.lists[kind])
  if (!list) return null
  if (list.error) return <NoAnswer error={list.error} retry={() => void readMore(kind, true)} />
  if (list.busy && none) return <LoadingMark kind="ytm" />
  if (list.next === null) return none ? <p className="py-8 text-center text-ink-2">{tr('No results.')}</p> : null
  return (
    <div className="flex justify-center py-6">
      <Button variant="ghost" disabled={list.busy} onClick={() => void readMore(kind)}>
        {list.busy ? tr('Searching…') : tr('More')}
      </Button>
    </div>
  )
}
