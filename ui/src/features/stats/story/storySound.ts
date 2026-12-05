import { useEffect, useRef } from 'react'
import { useSettings } from '../../../app/settings'
import type { LibraryTrack } from '../../../shared/api'
import { snippetStart } from '../../blind/rounds'
import { useCasting } from '../../player/castStore'
import { useSample } from '../../player/sample'
import { queueBack, saveSessionNow, thawSession } from '../../player/session'
import { vias } from '../../player/sources'
import { usePlayer } from '../../player/store'
import { closeWatch } from '../../player/watch'
import { inRoom, useRoom } from '../../rooms/room'

/** What the story took the player from, and the song it put there. */
interface Taken {
  before: ReturnType<typeof queueBack>
  songId: number
}

const playsOurs = (songId: number) => {
  const { list, index } = usePlayer.getState()
  return list[index]?.id === songId
}

/**
 * The period's top song under the story, from 30 % in, through the player: stored sources only (the story never
 * searches). The user's queue is kept and given back when the story closes.
 * `audible`: there is a sound to mute. `muted`: Settings › Sound in the recap is off.
 */
export function useStorySound(song: LibraryTrack | undefined, paused: boolean) {
  const on = useSettings((s) => s.settings.recapSound)
  const casting = useCasting((s) => s.device !== null)
  const listening = useRoom((s) => inRoom(s.status))
  const via = song && vias(song)[0]
  // Not while the sound goes elsewhere (a cast, a listening room).
  const audible = !!via && !casting && !listening
  const taken = useRef<Taken | null>(null)

  useEffect(() => {
    const player = usePlayer.getState()
    const was = taken.current
    if (!audible || !on || paused) {
      if (was && playsOurs(was.songId)) player.pauseNow()
      return
    }
    if (was) {
      if (playsOurs(was.songId) && !player.playing) player.toggle()
      return
    }
    taken.current = { before: queueBack(player), songId: song!.id }
    // The user's queue goes to disk and saving stops: a crash mid-story resumes their music, not ours.
    void saveSessionNow()
    useSample.setState({ by: 'recap' })
    player.resume({ list: [song!], index: 0, order: [0], shuffle: player.shuffle, repeat: 'off', positionMs: snippetStart(song!.durationMs ?? 0), via })
  }, [audible, on, paused])

  useEffect(
    () => () => {
      const was = taken.current
      if (!was) return
      taken.current = null
      const player = usePlayer.getState()
      // Something else was started meanwhile (a link, a file opened): that stays.
      const ours = playsOurs(was.songId)
      if (ours) {
        player.pauseNow()
        // A watch page opened for our song never stays over the app.
        closeWatch()
      }
      useSample.setState({ by: null })
      if (ours && was.before) player.resume(was.before)
      thawSession()
    },
    [],
  )

  return { audible, muted: !on, toggleMute: () => useSettings.getState().update({ recapSound: !on }) }
}
