import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type PlayerCommand, type PlayerStatus } from '../../shared/api'
import { NO_FADE } from './fade'
import { onListenEnd } from './listens'
import { pollStatus } from './pollStatus'
import { seeded } from './seeded'
import { onQueueEnd, usePlayer } from './store'

// The Rust engine as it is for real: slow to obey, its reports late. Random presses on it, always the same ones: the song shown
// is the song heard, and no other.
const RUNS = 400
const LENGTH = 200_000

let random = seeded(1)
const upTo = (ms: number) => Math.floor(random() * ms)
const player = usePlayer.getState
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const settled = () => wait(2_000)

/** crates/player `queue.rs` and `lib.rs`: one command after the other, then a new status, else one every 100 ms. */
const engine = { run: 0, items: [] as string[], at: 0, position: 0, paused: true, open: false }
let status: PlayerStatus
/** The songs heard. */
const heard = new Set<string>()
let free = 0
const starts = (at: number) => {
  Object.assign(engine, { at, position: 0 })
  if (engine.items[at]) heard.add(engine.items[at])
}
function obey(command: PlayerCommand) {
  if (command.type === 'play') {
    Object.assign(engine, { run: command.run, items: [...command.paths], paused: false, open: true })
    starts(0)
  } else if (command.type === 'truncate') engine.items.length = Math.min(engine.items.length, engine.at + 1)
  else if (command.type === 'toggle' && engine.open) engine.paused = !engine.paused
  else if (command.type === 'seek' && engine.open) engine.position = command.ms
  else if (command.type === 'stop') Object.assign(engine, { items: [], at: 0, open: false })
}
function publish() {
  const path = (engine.open && engine.items[engine.at]) || null
  status = { run: engine.run, path, positionMs: engine.position, durationMs: path ? LENGTH : null, paused: !engine.open || engine.paused, upcoming: engine.items.slice(engine.at + 1), error: null, refused: [], ended: engine.open && !path, trimEndMs: null }
}
function tick() {
  if (engine.open && !engine.paused && engine.items[engine.at]) {
    engine.position += 100
    if (engine.position >= LENGTH) starts(engine.at + 1)
  }
  publish()
}
const sounds = () => (engine.open && !engine.paused && engine.items[engine.at]) || null

let stops: (() => void)[]
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(api, 'localPrepare').mockImplementation(() => new Promise((done) => setTimeout(done, upTo(600))))
  vi.spyOn(api, 'player').mockImplementation((command) => {
    free = Math.max(free, Date.now()) + (command.type === 'play' ? 5 + upTo(120) : upTo(5))
    setTimeout(() => (obey(command), publish()), free - Date.now())
    return Promise.resolve(undefined as never)
  })
  // Read, then on its way: what was asked meanwhile is not in it.
  const ask = async () => {
    await new Promise((done) => setTimeout(done, upTo(30)))
    const read = status
    await new Promise((done) => setTimeout(done, upTo(150)))
    return read
  }
  publish()
  const timer = setInterval(tick, 100)
  stops = [() => clearInterval(timer), pollStatus(ask, (read) => player().onLocal(read))]
  useStore.setState({ tracks: [], notFound: [], notify: vi.fn(() => 0) })
  onQueueEnd(async () => false)
})
afterEach(() => {
  for (const stop of stops) stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const songs = (from: number, count: number) => Array.from({ length: count }, (_, i): LibraryTrack => ({ id: from + i, added: 0, addedAt: null, title: `Song ${from + i}`, artist: `Artist ${from + i}`, album: null, durationMs: LENGTH, isrc: null, ids: { local: `C:/${from + i}.flac` } }))
const pathOf = (id: number | undefined) => `C:/${id}.flac`

it('random presses on a slow engine: the title is the song that sounds, from the press on', async () => {
  const wrong: string[] = []
  const counted: number[] = []
  stops.push(onListenEnd((play) => counted.push(play.trackId)))
  for (let run = 1; run <= RUNS; run++) {
    random = seeded(run)
    const queue = songs(run * 100, 8)
    usePlayer.setState({ repeat: 'off', shuffle: false, fade: NO_FADE, normalise: run % 2 === 0, skipSilence: false })
    const log: string[] = []
    const fail = (what: string) => wrong.push(`${run}${run % 2 ? '' : ' normalised'}: ${what} after ${log.join(', ')}`)
    counted.length = 0
    player().playTracks(queue, upTo(8))
    await wait(upTo(3_000))
    for (let n = 1 + upTo(4); n > 0; n--) {
      const press = ['click', 'click', 'other list', 'next', 'previous', 'end'][upTo(6)]
      const before = player().index
      let wanted: number | undefined
      if (press === 'click') void player().playAt(upTo(player().list.length))
      else if (press === 'other list') player().playTracks([...queue].reverse().slice(0, 2 + upTo(6)), 0)
      else if (press === 'next') player().step(1)
      else if (press === 'previous') player().step(-1)
      else {
        // The engine goes on by itself, then what comes next changes.
        engine.position = LENGTH - 100
        await wait(upTo(400))
      }
      log.push(`${press} ${before}→${player().index}`)
      // Next on the last song, Previous on the first: no song asked for, what plays or comes goes on.
      if (press !== 'end' && !((press === 'next' || press === 'previous') && player().index === before)) wanted = player().list[player().index].id
      // Songs like it, once some are found: the queue grows while the engine is being told.
      if (upTo(3) === 0) player().enqueue(songs(run * 100 + 50 + n * 5, 1), false, false)
      if (upTo(4) === 0) await wait(upTo(300))
      else {
        const shown = new Set<number | undefined>()
        const off = usePlayer.subscribe((s, prev) => void (s.now !== prev.now && shown.add(s.now?.trackId)))
        await settled()
        off()
        shown.delete(wanted)
        if (wanted !== undefined && shown.size) fail(`title jumped to ${[...shown]} for ${wanted}`)
      }
    }
    await settled()
    if (sounds() !== pathOf(player().now?.trackId) && sounds()) fail(`shown ${player().now?.trackId}, heard ${sounds()}`)
    if (player().list[player().index].id !== player().now?.trackId) fail(`Next goes on from ${player().list[player().index].id}, shown ${player().now?.trackId}`)
    if (player().playing !== !!sounds()) fail(`playing ${player().playing}, heard ${sounds()}`)
    const never = counted.filter((id) => !heard.has(pathOf(id)))
    if (never.length) fail(`a play counted for ${never}, never heard`)
  }
  expect(wrong.length, `${new Set(wrong.map((line) => line.split(':')[0])).size} of ${RUNS} runs:\n${wrong.slice(0, 12).join('\n')}`).toBe(0)
}, 30_000)
