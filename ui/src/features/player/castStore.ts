import { create } from 'zustand'
import { useStore } from '../../app/store'
import { api, type CastDevice, type CastStatus, type LibraryTrack } from '../../shared/api'
import { explain } from '../../shared/errors'
import { tr } from '../../shared/i18n/i18n'
import { afterCast, hear, NOTHING_HEARD } from './castRules'
import { albumEndsHere, stopSleep, useSleep } from './sleep'
import { castable } from './sources'
import { passOver, usePlayer } from './store'

/** The cast under way, kept past its box: where it plays and what the device last said. */
export const useCasting = create<{ device: CastDevice | null; status: CastStatus | null }>(() => ({ device: null, status: null }))

const POLL_MS = 1000
/** Questions left unanswered in a row before the device is given up on. */
const SILENCES = 5
/** A timed sleep ends the cast this long before its time: the timer is forgotten once due, and answers take a while. */
const SLEEP_MARGIN_MS = 5000

// Bumped by each cast and each end: an older follow-up stops there.
let session = 0
// The device last asked to play, '' once the cast ended.
let asked = ''
// The volume still to send: a dragged slider sends the last place, one request at a time.
let wantedVolume: number | null = null
let sendingVolume = false

function finish(notice?: string) {
  session++
  asked = ''
  useCasting.setState({ device: null, status: null })
  if (notice) useStore.getState().notify(notice, { kind: 'info' })
}

/** Plays a song of the library (your file or your server's) on `device`, stops it here, and follows it there. */
export async function startCast(device: CastDevice, track: LibraryTrack, positionMs: number) {
  const mine = ++session
  asked = device.id
  // Another speaker picked while one plays: that one is told to stop. Not waited for: it may not answer.
  const playing = useCasting.getState().device
  if (playing && playing.id !== device.id) void api.castControl(playing.id, 'stop', 0).catch(() => {})
  try {
    await api.castPlay(device.id, track.id, `${track.title} - ${track.artist}`, positionMs)
  } catch (e) {
    // The file served to the cast before this one may be gone: it ends too.
    if (mine === session) finish()
    throw e
  }
  // Stopped, or sent elsewhere, while the device was starting: it is told to stop. Not for the same one asked twice.
  if (mine !== session) {
    if (asked !== device.id) await api.castControl(device.id, 'stop', 0)
    return
  }
  useCasting.setState({ device, status: null })
  // The song plays over there now: not here too.
  if (usePlayer.getState().playing) usePlayer.getState().pauseNow()
  void follow(device, track.id, mine)
}

/** Asks the device where it is, once a second, as long as this cast is the one. */
async function follow(device: CastDevice, trackId: number, mine: number) {
  let heard = NOTHING_HEARD
  let silences = 0
  while (mine === session) {
    await new Promise((done) => setTimeout(done, POLL_MS))
    if (mine !== session) return
    // The sleep timer only pauses what plays here: the device is told here.
    const sleep = useSleep.getState().ends
    if (typeof sleep === 'number' && Date.now() >= sleep - SLEEP_MARGIN_MS) return controlCast('stop').catch(() => {})
    const status = await api.castStatus(device.id).catch(() => null)
    if (mine !== session) return
    if (!status) {
      if (++silences >= SILENCES) return finish()
      continue
    }
    silences = 0
    const [next, turn] = hear(heard, status, Date.now())
    heard = next
    // A volume on its way: what the device says is the one before.
    const volume = sendingVolume ? (useCasting.getState().status?.volume ?? status.volume) : status.volume
    useCasting.setState({ status: { ...status, volume } })
    if (turn === 'stopped') return finish()
    if (turn === 'ended') return goOn(device, trackId, mine).catch((e: unknown) => finish(explain(e).text))
  }
}

/** The song ended over there: the queue's next one, here (paused) and there. */
async function goOn(device: CastDevice, trackId: number, mine: number) {
  const player = usePlayer.getState()
  // Moved on here meanwhile: nothing more is sent there.
  if (player.playing || player.now?.trackId !== trackId) return finish()
  const skip = (index: number) => passOver(player.list[index], player.skipLong)
  const sleep = useSleep.getState().ends
  // shortcut: "end of chapter" waits for the end of the file, a device is not watched chapter by chapter.
  if (sleep === 'song' || sleep === 'chapter' || (sleep === 'album' && albumEndsHere(player, skip))) {
    stopSleep()
    return finish()
  }
  const { tracks } = useStore.getState()
  const fresh = (index: number) => tracks.find((track) => track.id === player.list[index]?.id) ?? player.list[index]
  const next = afterCast(player.order, player.index, player.repeat, (index) => castable(fresh(index)), skip)
  if (!next) return finish(tr('Casting stopped: the queue is over'))
  await player.playAt(next.index, undefined, { hold: true })
  if (mine !== session) return
  if (!next.castable) return finish(tr('Casting stopped: the next song isn’t from your files or your music server'))
  await startCast(device, fresh(next.index), 0)
}

export async function controlCast(action: 'pause' | 'play' | 'stop') {
  const { device } = useCasting.getState()
  if (!device) return
  // Stopped here whatever the device answers.
  if (action === 'stop') finish()
  await api.castControl(device.id, action, 0)
}

export async function setCastVolume(level: number) {
  const { device, status } = useCasting.getState()
  if (!device || !status) return
  useCasting.setState({ status: { ...status, volume: level } })
  wantedVolume = level
  if (sendingVolume) return
  sendingVolume = true
  try {
    while (wantedVolume !== null) {
      const next: number = wantedVolume
      wantedVolume = null
      await api.castVolume(device.id, next)
    }
  } finally {
    sendingVolume = false
  }
}
