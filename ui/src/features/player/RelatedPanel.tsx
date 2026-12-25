import { MusicNotes } from '@phosphor-icons/react'
import { useEffect, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Shelf } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { RoundButton } from '../../shared/ui/controls'
import { CaretRight as HideCaret } from '../../shared/ui/directional'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { NoAnswer, useAnswer } from '../ytm/answer'
import { YouTubeShelf } from '../ytm/YouTubeShelf'
import { useNowVideo, useSettledVideo } from './relatedSong'
import { usePlayer } from './store'

/** The shelves of a song (`video`). The last song's stay while the next one settles: nothing blinks when skipping. */
function RelatedShelves({ video }: { video: string }) {
  const { answer, error, retry } = useAnswer(video, () => api.ytmRelated(video))
  const hideExplicit = useSettings((s) => s.settings.hideExplicit)
  if (error) return <NoAnswer error={error} retry={retry} />
  if (!answer) return <LoadingMark kind="ytm" />
  const shelves = answer.map((shelf): Shelf => (hideExplicit ? { ...shelf, items: shelf.items.filter((item) => !item.track?.explicit) } : shelf)).filter((shelf) => shelf.items.length > 0)
  if (!shelves.length) return <EmptyState icon={MusicNotes} text={tr('Nothing related to this song')} />
  return shelves.map((shelf, at) => <YouTubeShelf key={at} shelf={shelf} />)
}

/** What YouTube Music puts beside the song playing: the third tab with Up next and Lyrics (`sidePanel` 'related'), and Now Playing's. */
export function RelatedPanel({ heading, onHide, className = '' }: { heading?: ReactNode; onHide: () => void; className?: string }) {
  const video = useNowVideo()
  const asked = useSettledVideo(video)
  const playing = usePlayer((s) => s.playing)
  // A page opened from here: Now Playing, over the pages, makes way.
  useEffect(() => useStore.subscribe((s, before) => void (s.view !== before.view && usePlayer.getState().setFull(false))), [])
  return (
    <aside data-waits="" aria-label={tr('Related')} className={`@container flex min-h-0 flex-col gap-2 ${className}`}>
      <div className="flex items-center gap-1 px-1">
        <span className="flex min-w-0 flex-1 items-center text-[0.8125rem] font-semibold">{heading ?? tr('Related')}</span>
        <RoundButton label={tr('Hide')} kind="plain" size="sm" onClick={onHide}>
          <HideCaret size={14} />
        </RoundButton>
      </div>
      <div className="scroll-quiet @max-xs:[&_h2]:text-base! -mx-1 flex min-h-0 flex-1 flex-col gap-7 overflow-x-hidden overflow-y-auto px-2 pt-1 pb-4">
        {!video ? (
          <EmptyState icon={MusicNotes} text={tr('Nothing related to this song')} />
        ) : asked ? (
          <RelatedShelves video={asked} />
        ) : playing ? (
          <LoadingMark kind="ytm" />
        ) : (
          <EmptyState icon={MusicNotes} text={tr('Nothing playing')} />
        )}
      </div>
    </aside>
  )
}
