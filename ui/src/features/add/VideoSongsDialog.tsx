import { Play, Stop } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDuration } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { RoundButton } from '../../shared/ui/controls'
import { Dialog, DialogFoot } from '../../shared/ui/Dialog'
import { Picture } from '../../shared/ui/Picture'
import { VirtualList } from '../../shared/ui/VirtualList'
import { usePlayer } from '../player/store'
import { SongPreview } from './SongPreview'
import { previewOf, type OfferedVideo } from './videoSongs'

const ROW = 44

/** The player stops while a preview plays, and goes on once the window is closed, unless the user started or changed it since. */
function usePlayerAside(previewing: boolean, onPlayer: () => void) {
  const stopped = useRef<number | null>(null)
  useEffect(() => {
    if (!previewing) return
    const { playing, playId, setPlaying } = usePlayer.getState()
    if (playing) {
      stopped.current = playId
      setPlaying(false)
    }
    // Started again meanwhile (a media key): it is what the user wants to hear.
    return usePlayer.subscribe((now, before) => {
      if (!now.playing || before.playing) return
      stopped.current = null
      onPlayer()
    })
  }, [previewing, onPlayer])
  useEffect(
    () => () => {
      const { playing, playId, setPlaying } = usePlayer.getState()
      if (stopped.current === playId && !playing) setPlaying(true)
      stopped.current = null
    },
    [],
  )
}

/** A pasted video that is a list of songs: 30 seconds of each to hear, all ticked, the ticked ones imported (videoSongs.ts). */
export function VideoSongsDialog({ video: { videoId, title, songs, choose } }: { video: OfferedVideo }) {
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  const [previewed, setPreviewed] = useState<number | null>(null)
  // The embed comes with the first preview, and stays.
  const [asked, setAsked] = useState(false)
  const [failed, setFailed] = useState(false)
  const stop = useCallback(() => setPreviewed(null), [])
  usePlayerAside(previewed !== null, stop)
  const span = useMemo(() => (previewed === null ? null : previewOf(songs, previewed)), [songs, previewed])
  const ticked = songs.filter((_, index) => !unticked.has(index))

  const tick = (index: number, on: boolean) => {
    const next = new Set(unticked)
    if (on) next.delete(index)
    else next.add(index)
    setUnticked(next)
  }
  const preview = (index: number) => {
    setAsked(true)
    setFailed(false)
    setPreviewed(previewed === index ? null : index)
  }

  return (
    <Dialog wide title={title} kicker={tr('Songs in this video')} onClose={() => choose('nothing')}>
      <div className="flex gap-5 phone:flex-col">
        <div className="relative h-50 w-89 max-w-full shrink-0 overflow-hidden rounded-lg bg-black">
          <Picture url={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} className="size-full object-cover" fallback={null} />
          {asked && (
            <SongPreview
              videoId={videoId}
              span={span}
              onEnd={stop}
              onFailed={() => {
                stop()
                setFailed(true)
              }}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 text-sm">
          <p className="text-ink-2">{tr('Untick the songs you don’t want. The others are found on YouTube and go in a new playlist.')}</p>
          {failed && <p role="alert">{tr('YouTube doesn’t let this video play here: no preview.')}</p>}
          <Button variant="ghost" onClick={() => setUnticked(new Set(ticked.length ? songs.keys() : []))} className="mt-auto">
            {ticked.length ? tr('Clear selection') : tr('Select all')}
          </Button>
        </div>
      </div>
      <div className="flex shrink-0 flex-col" style={{ height: `min(${songs.length * ROW}px, 40vh)` }}>
        <VirtualList items={songs} rowHeight={ROW}>
          {(song, index) => (
            <div role="listitem" className={`flex h-full items-center gap-2 rounded-md pe-3 ps-1 hover:bg-raised ${previewed === index ? 'bg-raised' : ''}`}>
              <RoundButton label={previewed === index ? tr('Stop') : tr('Play 30 seconds of {title}', { title: song.title })} kind="plain" size="sm" onClick={() => preview(index)}>
                {previewed === index ? <Stop size={14} weight="fill" /> : <Play size={14} weight="fill" />}
              </RoundButton>
              <label className="flex h-full min-w-0 flex-1 items-center gap-3">
                <input type="checkbox" className="size-3.5 shrink-0 accent-ink" checked={!unticked.has(index)} onChange={(e) => tick(index, e.target.checked)} />
                <span dir="auto" title={song.title} className="min-w-0 flex-1 truncate text-start text-[0.8125rem]">
                  {song.title}
                </span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">{formatDuration(song.startMs) || '0:00'}</span>
              </label>
            </div>
          )}
        </VirtualList>
      </div>
      <DialogFoot className="flex-wrap justify-between gap-2">
        <Button variant="ghost" onClick={() => choose('whole')}>
          {tr('Add the whole video')}
        </Button>
        <Button disabled={!ticked.length} onClick={() => choose(ticked)}>
          {trn(ticked.length, 'Import {n} song', 'Import {n} songs')}
        </Button>
      </DialogFoot>
    </Dialog>
  )
}
