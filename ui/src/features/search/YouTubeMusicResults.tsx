import { useStore } from '../../app/store'
import type { YtmCorrected } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { NoAnswer } from '../ytm/answer'
import type { Kind } from './results'
import { readMore, useSearchPage } from './searchPage'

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
