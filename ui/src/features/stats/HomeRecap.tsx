import { useEffect, useMemo, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Play } from '../../shared/api'
import { recapSpans, spanRange, type RecapSpan } from './recap'
import { RecapReady } from './RecapBanner'
import { seeRecap, spanKey } from './recapOffer'

/** The recap was played or put away: not offered on Home again (synced, as the listening history is). */
export function markRecapSeen(span: RecapSpan) {
  const { settings, update } = useSettings.getState()
  update({ recapSeen: seeRecap(settings.recapSeen, span) })
}

/** Home's card for a recap just come due (`due`: recapDue's, first choice first): the first with an hour of music. */
export default function HomeRecap({ due }: { due: RecapSpan[] }) {
  const tracks = useStore((s) => s.tracks)
  const [history, setHistory] = useState<Play[] | null>(null)
  // The first choice starts the earliest: its plays hold the others'.
  const since = Math.floor(spanRange(due[0])[0] / 1000)
  useEffect(() => {
    api.playHistory(since).then(setHistory, () => {})
  }, [since])
  const spans = useMemo(() => history && recapSpans(history, tracks).map(spanKey), [history, tracks])
  const offered = spans && due.find((span) => spans.includes(spanKey(span)))
  if (!history || !offered) return null
  return (
    <RecapReady
      key={spanKey(offered)}
      history={history}
      tracks={tracks}
      spans={[offered]}
      onPlay={(span) => {
        markRecapSeen(span)
        useStore.getState().go({ name: 'stats', recap: span })
      }}
      onDismiss={() => markRecapSeen(offered)}
    />
  )
}
