import { ClockCounterClockwise } from '@phosphor-icons/react'
import { useMemo, type ReactNode } from 'react'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type YtmHistoryDay } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { HiddenExplicit } from '../library/HiddenVideos'
import { TrackTable } from '../library/TrackTable'
import { useExplicit } from '../library/useExplicit'
import { remoteTrack } from '../player/store'
import { NoAnswer, SignInFirst, useAnswer } from './answer'
import { dayName } from './words'

/** The account's songs, newest first, and the day each was played, as YouTube Music says it. */
function songsByDay(days: YtmHistoryDay[]) {
  const dayOf = new Map<LibraryTrack, string>(days.flatMap(({ title, tracks }) => tracks.map((track) => [remoteTrack(track), dayName(title)] as const)))
  return { songs: [...dayOf.keys()], dayOf }
}

/** Each day over its first song shown, by that song's row. */
export function headingsOf(songs: LibraryTrack[], dayOf: Map<LibraryTrack, string>) {
  return new Map(songs.flatMap((song, row) => (row && dayOf.get(songs[row - 1]) === dayOf.get(song) ? [] : [[row, dayOf.get(song) ?? ''] as const])))
}

function Days() {
  const { answer: days, error, retry } = useAnswer('history', api.ytmHistory)
  const { songs, dayOf } = useMemo(() => songsByDay(days ?? []), [days])
  const { kept, hidden } = useExplicit(songs)
  const headings = useMemo(() => headingsOf(kept, dayOf), [kept, dayOf])
  const nothing = <EmptyState icon={ClockCounterClockwise} text={tr('YouTube Music has no history to show. It may be paused on your account.')} />
  return <TrackTable tracks={kept} headings={headings} empty={error ? <NoAnswer error={error} retry={retry} /> : days ? !hidden.length && nothing : <LoadingMark kind="ytm" />} footer={<HiddenExplicit tracks={hidden} />} />
}

/** What the account played on YouTube Music, wherever it was. Shown live: nothing of it goes into Legato's history, stats or mixes. `tabs`: the History page's. */
export function AccountHistory({ tabs }: { tabs: ReactNode }) {
  const signedIn = useStore((s) => s.status.youtube.connected)
  return (
    <>
      <PageHeader title={tr('History')} sub={tr('Read from your YouTube Music account, apart from Legato’s own history, stats and mixes.')} />
      {tabs}
      {signedIn ? <Days /> : <SignInFirst />}
    </>
  )
}
