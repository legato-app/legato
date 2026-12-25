import { useEffect, useState, useSyncExternalStore } from 'react'
import { useScreen } from '../../shared/screen'
import { useNowTrack, usePlayer } from './store'

/** How long a song plays before its Related page is asked: skipping through songs asks nothing. */
export const SETTLE_MS = 5000

/** `ask(video)` once it has played a while with the panel in sight; the way out forgets it. */
export function whenSettled({ video, asked, playing, seen }: { video?: string; asked?: string; playing: boolean; seen: boolean }, ask: (video: string) => void) {
  if (!video || video === asked || !playing || !seen) return
  const timer = setTimeout(() => ask(video), SETTLE_MS)
  return () => clearTimeout(timer)
}

/** The YouTube id of the song playing, whatever plays it. */
export function useNowVideo() {
  const playing = usePlayer((s) => s.now?.youtubeId)
  const track = useNowTrack()
  return playing ?? track?.ids.youtube
}

const listen = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/** The song whose Related page shows, `video` being the one playing: at once when a press opened the panel, not when it comes back at launch. */
export function useSettledVideo(video: string | undefined) {
  const [asked, setAsked] = useState(() => (navigator.userActivation?.isActive ? video : undefined))
  const playing = usePlayer((s) => s.playing)
  const shown = useSyncExternalStore(listen, () => !document.hidden)
  const seen = useScreen((s) => s.on) && shown
  useEffect(() => whenSettled({ video, asked, playing, seen }, setAsked), [video, asked, playing, seen])
  return asked
}
