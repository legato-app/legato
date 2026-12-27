import { useEffect, useRef } from 'react'
import { usePlayer } from '../player/store'
import { embedAddress, parseYt, ytPost } from '../player/youtube'
import { tr } from '../../shared/i18n/i18n'

/**
 * A few seconds of a video in an embed of its own, in sight (YouTube's rules: 200×200 at least): the queue, the history and
 * what others see of the player know nothing of it. `span`: the seconds to play, another one plays at once, null stops.
 * `onFailed`: YouTube won't play this video here.
 */
export function SongPreview({ videoId, span, onEnd, onFailed }: { videoId: string; span: { start: number; end: number } | null; onEnd: () => void; onFailed: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const loaded = useRef(false)
  // This span was heard: an end told before is the last one's.
  const heard = useRef(false)
  const volume = usePlayer((s) => s.volume)
  const tell = useRef({ span, onEnd, onFailed })
  useEffect(() => {
    tell.current = { span, onEnd, onFailed }
  })

  const play = (wanted: typeof span) => {
    heard.current = false
    if (!wanted) return ytPost(frame.current, 'command', 'pauseVideo')
    ytPost(frame.current, 'command', 'loadVideoById', [{ videoId, startSeconds: wanted.start, endSeconds: wanted.end }])
  }
  useEffect(() => {
    if (loaded.current) play(span)
    // play reads refs, and the video never changes under one window.
  }, [span])
  useEffect(() => {
    if (loaded.current) ytPost(frame.current, 'command', 'setVolume', [Math.round(volume * 100)])
  }, [volume])
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const update = e.source === frame.current?.contentWindow ? parseYt(e.origin, e.data) : undefined
      if (!update || !tell.current.span) return
      if (update.error !== undefined || update.refused !== undefined) return tell.current.onFailed()
      if (update.state === 1) heard.current = true
      if (update.state === 0 && heard.current) tell.current.onEnd()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <iframe
      ref={frame}
      title={tr('YouTube player')}
      src={embedAddress(videoId, { autoplay: false })}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={() => {
        loaded.current = true
        ytPost(frame.current, 'listening')
        ytPost(frame.current, 'command', 'setVolume', [Math.round(usePlayer.getState().volume * 100)])
        play(tell.current.span)
      }}
      // Black once the span is heard: the picture under it shows again.
      className={`pointer-events-none absolute inset-0 size-full ${span ? '' : 'invisible'}`}
    />
  )
}
