import { SpeakerHigh } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { api, type CastDevice } from '../../shared/api'
import { inPlainWords } from '../../shared/diag'
import { formatDuration } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { Dialog } from '../../shared/ui/Dialog'
import { controlCast, setCastVolume, startCast } from './castStore'
import { useCasting } from './casting'
import { positionNow } from './Progress'
import { castable, isNative } from './sources'
import { useNowTrack, usePlayer } from './store'
import { barFill } from '../../shared/ui/controls'

/** Settings › Devices › Cast to speakers: the speakers and TVs on this network, one click to play the song on one. */
export function CastDialog({ onClose }: { onClose: () => void }) {
  const track = useNowTrack()
  const now = usePlayer((s) => s.now)
  const on = useCasting((s) => s.device)
  const status = useCasting((s) => s.status)
  const [devices, setDevices] = useState<CastDevice[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api.castScan().then(
      (d) => live && setDevices(d),
      (e) => live && (setDevices([]), setError(inPlainWords(e))),
    )
    return () => {
      live = false
    }
  }, [])
  // Playing from your file or your server now, and a song a speaker can be given.
  const ready = !!track && isNative(now?.via) && castable(track)
  const said = (e: unknown) => setError(inPlainWords(e))
  const start = (d: CastDevice) => {
    if (!track) return
    setError('')
    startCast(d, track, Math.round(positionNow())).catch(said)
  }
  const control = (action: 'pause' | 'play' | 'stop') => void controlCast(action).catch(said)
  const button = 'rounded-full border border-line px-3 py-1 text-sm hover:text-ink'
  // A place of 0 is written too.
  const time = (ms: number) => formatDuration(ms) || '0:00'
  return (
    <Dialog title={tr('Cast to speakers')} onClose={onClose}>
      {on && (
        <div className="mb-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{tr('Playing on {name}', { name: on.name })}</span>
            <button onClick={() => control('pause')} className={button}>
              {tr('Pause')}
            </button>
            <button onClick={() => control('play')} className={button}>
              {tr('Play')}
            </button>
            <button onClick={() => control('stop')} className={button}>
              {tr('Stop casting')}
            </button>
          </div>
          {status && status.positionMs !== null && status.durationMs !== null && (
            <span className="text-xs text-ink-2 tabular-nums">
              {time(status.positionMs)} / {time(status.durationMs)}
            </span>
          )}
          {status && status.volume !== null && (
            <label className="flex items-center gap-2 text-ink-3">
              <SpeakerHigh size={15} />
              <input dir="ltr" type="range" aria-label={tr('Volume')} min={0} max={100} step={1} value={status.volume} onChange={(e) => void setCastVolume(+e.target.value).catch(said)} className="bar w-40" style={barFill(status.volume)} />
            </label>
          )}
        </div>
      )}
      {!ready && !on && <p className="text-sm text-ink-2">{tr('Only songs from your files or your music server can be cast.')}</p>}
      {devices === null && <p className="text-sm text-ink-2">{tr('Looking for speakers on this network…')}</p>}
      {devices?.length === 0 && !error && <p className="text-sm text-ink-2">{tr('No speaker found on this network')}</p>}
      <div className="flex flex-col gap-1">
        {devices?.map((d) => (
          <button key={d.id} disabled={!ready} onClick={() => start(d)} className="rounded-lg px-3 py-2 text-start text-sm hover:bg-raised disabled:opacity-50">
            {d.name}
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-sm text-ink-2">{error}</p>}
    </Dialog>
  )
}
