import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type PlayerCommand, type PlayerStatus, type Refused } from '../../shared/api'
import { lastRun } from './engineForTests'
import { NO_FADE } from './fade'
import { startSleep, stopSleep } from './sleep'
import { onQueueEnd, usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))

const pathOf = (id: number) => `C:/music/${id}.flac`
const local = (id: number, durationMs = 200_000): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs, isrc: null, ids: { local: pathOf(id) } })
const settle = () => new Promise((resolve) => setTimeout(resolve))
const p = () => usePlayer.getState()

/** The Rust engine as the store sees it (crates/player queue.rs): plays the run it was given, gapless, until told otherwise. */
const engine = { items: [] as string[], at: 0, plays: [] as string[][], heard: [] as string[], position: 0 }
function command(cmd: PlayerCommand) {
  if (cmd.type === 'play') {
    Object.assign(engine, { items: [...cmd.paths], at: 0, position: 0 })
    engine.plays.push(cmd.paths)
    engine.heard.push(cmd.paths[0])
  } else if (cmd.type === 'truncate') engine.items.length = Math.min(engine.items.length, engine.at + 1)
  else if (cmd.type === 'stop') Object.assign(engine, { items: [], at: 0 })
  return Promise.resolve(undefined as never)
}
/** What PlayerBar's poll hands to the store. */
function report(refused: Refused[] = []) {
  const path = engine.items[engine.at] ?? null
  const status: PlayerStatus = { run: lastRun(), path, positionMs: engine.position, durationMs: 200_000, paused: path === null, upcoming: engine.items.slice(engine.at + 1), error: null, refused, ended: path === null && engine.items.length > 0, trimEndMs: null }
  p().onLocal(status)
}
/** The song in the engine plays to its end; `seen`: the store hears of it (its next poll). */
async function songEnds(seen = true) {
  engine.position = 1000
  report()
  engine.at++
  engine.position = 0
  const path = engine.items[engine.at]
  if (path) engine.heard.push(path)
  if (seen) report()
  await settle()
}
/** Song ids heard so far. */
const heard = () => engine.heard.map((path) => Number(/(\d+)\.flac/.exec(path)![1]))

async function playing(ids: number[], from = 0) {
  p().playTracks(ids.map((id) => local(id)), from)
  await settle()
  report()
}

beforeEach(() => {
  Object.assign(engine, { items: [], at: 0, plays: [], heard: [], position: 0 })
  vi.spyOn(api, 'player').mockImplementation(command)
  useStore.setState({ tracks: [], notify: vi.fn(() => 0) })
  usePlayer.setState({ repeat: 'off', shuffle: false, smartShuffle: false, skipLong: 0, fade: NO_FADE })
  onQueueEnd(async () => false)
})
afterEach(() => {
  stopSleep()
  vi.restoreAllMocks()
})

describe('what comes next changed while local songs play one after the other', () => {
  it('Play next: the song comes right after the one playing, which goes on', async () => {
    await playing([1, 2, 3])
    p().enqueue([local(9)], true)
    expect(engine.plays).toHaveLength(1)
    for (let n = 0; n < 3; n++) await songEnds()
    expect(heard()).toEqual([1, 9, 2, 3])
    expect(p().now?.trackId).toBe(3)
  })

  it('Add to queue: after the songs already queued, before the rest of the list', async () => {
    await playing([1, 2, 3])
    p().enqueue([local(8)], false)
    p().enqueue([local(9)], false)
    for (let n = 0; n < 4; n++) await songEnds()
    expect(heard()).toEqual([1, 8, 9, 2, 3])
  })

  it('a song removed from Up next is not heard', async () => {
    await playing([1, 2, 3])
    p().dequeue(1)
    await songEnds()
    expect(heard()).toEqual([1, 3])
  })

  it('a song removed further on: the ones before it still follow with no gap', async () => {
    await playing([1, 2, 3, 4])
    p().dequeue(2)
    await songEnds()
    // Still the run given at the start: 1 and 2 are chained by the engine.
    expect(engine.plays).toHaveLength(1)
    expect(p().now?.trackId).toBe(2)
    await songEnds()
    expect(heard()).toEqual([1, 2, 4])
  })

  it.each<[string, () => void, number[]]>([
    ['moved with the keyboard', () => p().move(2, 1), [1, 3, 2]],
    ['dragged', () => p().moveTo(2, 1), [1, 3, 2]],
    ['dropped in from a page', () => p().enqueueAt([local(9)], 1), [1, 9, 2, 3]],
    ['cleared', () => p().clearNext(), [1]],
  ])('Up next %s: heard as shown, then a stop', async (_what, change, expected) => {
    await playing([1, 2, 3])
    change()
    for (let n = 0; n < expected.length; n++) await songEnds()
    expect(heard()).toEqual(expected)
    expect(p().playing).toBe(false)
  })

  it('Repeat one chosen in a menu, which sets it directly', async () => {
    await playing([1, 2])
    usePlayer.setState({ repeat: 'one' })
    await songEnds()
    expect(heard()).toEqual([1, 1])
  })

  it('Shuffle turned on, and off again', async () => {
    await playing([1, 2, 3, 4, 5, 6])
    p().toggleShuffle()
    const shuffled = p().order.map((i) => p().list[i].id)
    for (let n = 0; n < 2; n++) await songEnds()
    expect(heard()).toEqual(shuffled.slice(0, 3))
    p().toggleShuffle()
    const after = p().order.slice(p().order.indexOf(p().index) + 1).map((i) => p().list[i].id)
    if (after.length) await songEnds()
    expect(heard().slice(3)).toEqual(after.slice(0, 1))
  })

  it('Skip long songs set while they play', async () => {
    p().playTracks([local(1), local(2, 3_600_000), local(3)], 0)
    await settle()
    report()
    usePlayer.setState({ skipLong: 10 })
    await songEnds()
    expect(heard()).toEqual([1, 3])
  })

  it('the sleep timer at the end of this song', async () => {
    await playing([1, 2])
    startSleep('song')
    await songEnds()
    expect(heard()).toEqual([1])
    expect(p().playing).toBe(false)
  })

  it('Play after the sleep timer stopped it: the song starts again', async () => {
    await playing([1, 2])
    startSleep('song')
    await songEnds()
    p().toggle()
    await settle()
    report()
    expect(heard()).toEqual([1, 1])
    expect(p()).toMatchObject({ playing: true, positionMs: 0, now: { trackId: 1, via: 'local' } })
    // The pause after it is a plain one.
    p().toggle()
    p().toggle()
    await settle()
    expect(heard()).toEqual([1, 1])
  })

  it('Play at the end of the queue, and after a dropped file', async () => {
    await playing([1])
    await songEnds()
    p().toggle()
    await settle()
    expect(heard()).toEqual([1, 1])
    p().playFiles([pathOf(5)])
    report()
    await songEnds()
    expect(p().playing).toBe(false)
    p().toggle()
    expect(heard()).toEqual([1, 1, 5, 5])
  })

  it('a change just after the engine moved on, before the store knows: the song that plays is the one shown', async () => {
    await playing([1, 2, 3])
    await songEnds(false)
    p().enqueue([local(9)], true)
    report()
    expect(p().now?.trackId).toBe(2)
    for (let n = 0; n < 2; n++) await songEnds()
    expect(heard()).toEqual([1, 2, 9, 3])
  })

  it('a change while the songs are being measured, before the engine is given them', async () => {
    usePlayer.setState({ skipSilence: true })
    vi.spyOn(api, 'localPrepare').mockResolvedValue(undefined as never)
    p().playTracks([local(1), local(2), local(3)], 0)
    p().dequeue(1)
    await settle()
    report()
    await songEnds()
    usePlayer.setState({ skipSilence: false })
    expect(heard()).toEqual([1, 3])
  })
})

describe('a song clicked while another one of the list plays', () => {
  it('the late word of the one that played changes nothing: its title does not come back', async () => {
    await playing([1, 2, 3], 2)
    const late = engine.position
    const run = lastRun()
    void p().playAt(0)
    // Said before the engine was told: song 3, which is also in the run given now.
    p().onLocal({ run, path: pathOf(3), positionMs: late, durationMs: 200_000, paused: false, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null })
    expect(p()).toMatchObject({ index: 0, playing: true, now: { trackId: 1 } })
    report()
    expect(p()).toMatchObject({ index: 0, now: { trackId: 1 } })
  })

  it('songs added to the queue while it is measured: it plays all the same', async () => {
    usePlayer.setState({ normalise: true })
    await playing([1, 2])
    let measured: () => void = () => {}
    vi.spyOn(api, 'localPrepare').mockReturnValueOnce(new Promise((done) => (measured = done)))
    p().playTracks([local(3)], 0)
    p().enqueue([local(4)], false, false)
    measured()
    await settle()
    usePlayer.setState({ normalise: false })
    expect(engine.items).toEqual([pathOf(3), pathOf(4)])
    expect(p().now).toMatchObject({ trackId: 3, path: pathOf(3) })
  })
})

it('the engine pauses by itself, its output stopped: shown paused, Play goes on from there', async () => {
  await playing([1, 2])
  engine.position = 40_000
  p().onLocal({ run: lastRun(), path: pathOf(1), positionMs: 40_000, durationMs: 200_000, paused: true, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null })
  expect(p()).toMatchObject({ playing: false, positionMs: 40_000, now: { trackId: 1 } })
  vi.mocked(api.player).mockClear()
  p().toggle()
  expect(vi.mocked(api.player).mock.calls.map(([cmd]) => cmd.type)).toContain('toggle')
  report()
  expect(p()).toMatchObject({ playing: true, positionMs: 40_000 })
  expect(engine.plays).toHaveLength(1)
})

it('the word about a sound output goes once one plays again, any other stays', async () => {
  const error = () => useStore.getState().error
  const at = (positionMs: number) => ((engine.position = positionMs), report())
  await playing([1, 2])
  at(40_000)
  useStore.setState({ error: "The sound output doesn't answer" })
  report()
  expect(error()).toBeDefined()
  // Sent further on, still without a sound.
  at(90_000)
  expect(error()).toBeDefined()
  at(90_250)
  expect(error()).toBeUndefined()
  useStore.setState({ error: 'Your music server cut the connection' })
  at(90_500)
  expect(error()).toBeDefined()
  useStore.setState({ error: undefined })
})

describe('a file that can’t be played', () => {
  const why = 'The format of the data has not been recognized.'
  const said = () => vi.mocked(useStore.getState().notify).mock.calls
  /** The engine can't open song `id`: out of its run, said once (player lib.rs `refuse`). */
  function refused(...ids: number[]) {
    engine.items = engine.items.filter((path) => !ids.map(pathOf).includes(path))
    report(ids.map((id) => ({ path: pathOf(id), why: `${pathOf(id)}: ${why}` })))
  }
  beforeEach(() => useStore.setState({ error: undefined }))
  afterEach(() => expect(useStore.getState().error).toBeUndefined())

  it('met in advance: nothing until its turn, then a word, and the song after it plays', async () => {
    await playing([1, 2, 3])
    refused(2)
    report()
    expect(said()).toEqual([])
    await songEnds()
    expect(said()).toEqual([[`${pathOf(2)}: ${why}`, { kind: 'error' }]])
    expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
    await songEnds()
    expect(said()).toHaveLength(1)
  })

  it('met at launch, in the queue come back paused: nothing, launch after launch', async () => {
    p().resume({ list: [1, 2, 3].map((id) => local(id)), index: 0, order: [0, 1, 2], shuffle: false, repeat: 'off', positionMs: 5_000, paused: true })
    await settle()
    refused(2)
    report()
    expect(said()).toEqual([])
    expect(p()).toMatchObject({ index: 0, playing: false, now: { trackId: 1 } })
  })

  it('met in advance, then another song is clicked: never said', async () => {
    await playing([1, 2, 3, 4])
    refused(2)
    void p().playAt(2)
    await settle()
    report()
    await songEnds()
    expect(p().now?.trackId).toBe(4)
    expect(said()).toEqual([])
  })

  it('the last of the list: said as it is tried, once, then a stop', async () => {
    await playing([1, 2])
    refused(2)
    await songEnds()
    expect(said()).toEqual([])
    expect(p().now?.trackId).toBe(2)
    refused(2)
    engine.items = [pathOf(2)]
    engine.at = 1
    report()
    await settle()
    expect(said()).toHaveLength(1)
    expect(p().playing).toBe(false)
  })

  it('clicked: said at once, and the next one plays', async () => {
    p().playTracks([local(1), local(2)], 0)
    await settle()
    refused(1)
    expect(said()).toHaveLength(1)
    expect(p()).toMatchObject({ index: 1, playing: true, now: { trackId: 2 } })
  })

  it('several in a row clicked: each said, and the song after them plays', async () => {
    p().playTracks([local(1), local(2), local(3)], 0)
    await settle()
    refused(1, 2)
    expect(said().map(([text]) => text)).toEqual([1, 2].map((id) => `${pathOf(id)}: ${why}`))
    expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
  })

  it('one met as the song after another one starts: each at its own turn', async () => {
    await playing([1, 2, 3, 4, 5])
    refused(2)
    engine.at++
    // The engine is on 3, and has just met 4.
    refused(4)
    expect(said().map(([text]) => text)).toEqual([`${pathOf(2)}: ${why}`])
    await songEnds()
    expect(said().map(([text]) => text)).toEqual([2, 4].map((id) => `${pathOf(id)}: ${why}`))
    expect(p().now?.trackId).toBe(5)
  })

  describe('Previous leads to it', () => {
    /** The engine as it is on the phone: the files `bad` never open, the run goes on without them. */
    async function plays(bad: number[]) {
      const paths = bad.map(pathOf)
      for (let met = [0]; met.length; ) {
        met = []
        while (paths.includes(engine.items[engine.at])) met.push(engine.at++)
        report(met.map((at) => ({ path: engine.items[at], why })))
        await settle()
      }
      engine.position = 5000
      report()
      engine.position = 0
    }

    it('goes back past it, and past the one before if it can’t play either', async () => {
      await playing([1, 2, 3, 4], 3)
      p().step(-1)
      await settle()
      await plays([2, 3])
      expect(p()).toMatchObject({ index: 0, playing: true, now: { trackId: 1 } })
      expect(said()).toHaveLength(2)
    })

    it('nothing before it plays: the song Previous was pressed on again', async () => {
      await playing([1, 2, 3], 2)
      p().step(-1)
      await settle()
      await plays([1, 2])
      expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
      usePlayer.setState({ repeat: 'all' })
      p().step(-1)
      await settle()
      await plays([1, 2])
      expect(p().now?.trackId).toBe(3)
    })

    it('one that began to play and breaks off later: the next song', async () => {
      await playing([1, 2, 3], 2)
      p().step(-1)
      await settle()
      await plays([])
      engine.at++
      report([{ path: pathOf(2), why }])
      await settle()
      expect(p()).toMatchObject({ index: 2, now: { trackId: 3 } })
    })
  })

  it('a music server’s song: at its turn too, no banner while another one plays', async () => {
    const lacks = "Your music server doesn't have this item"
    const path = 'server:s1:b'
    p().playTracks([local(1), { ...local(2), ids: { server: 's1:b' } }, local(3)], 0)
    await settle()
    engine.items = engine.items.filter((item) => item !== path)
    report([{ path, why: lacks }])
    expect(said()).toEqual([])
    expect(useStore.getState().error).toBeUndefined()
    await songEnds()
    expect(said()).toEqual([[`“Song 2”: ${lacks}`, { kind: 'error' }]])
    expect(p().now?.trackId).toBe(3)
  })

  it('a music server’s song cut midway is not one heard to the end', async () => {
    const recorded = vi.spyOn(api, 'recordPlay').mockResolvedValue(undefined as never)
    const path = 'server:s1:b'
    p().playTracks([{ ...local(2), ids: { server: 's1:b' } }, local(3)], 0)
    await settle()
    recorded.mockClear()
    for (engine.position = 500; engine.position <= 40_000; engine.position += 500) report()
    engine.position = 0
    engine.items = engine.items.filter((item) => item !== path)
    report([{ path, why: 'Your music server cut the connection' }])
    expect(recorded.mock.calls).toMatchObject([[{ trackId: 2, completed: false }]])
    expect(useStore.getState().error).toBe('“Song 2”: Your music server cut the connection')
    expect(p().now?.trackId).toBe(3)
    useStore.setState({ error: undefined })
  })

  it('of a run left behind: never said', async () => {
    await playing([1, 2, 3])
    const before = lastRun()
    p().playTracks([local(1), local(2), local(3)], 0)
    await settle()
    p().onLocal({ run: before, path: pathOf(1), positionMs: 0, durationMs: null, paused: false, upcoming: [], error: null, refused: [{ path: pathOf(1), why }], ended: false, trimEndMs: null })
    expect(said()).toEqual([])
  })

  it('is not a listen: neither in the history nor scrobbled', async () => {
    const recorded = vi.spyOn(api, 'recordPlay').mockResolvedValue(undefined as never)
    p().playTracks([local(1), local(2)], 0)
    recorded.mockClear()
    await settle()
    refused(1)
    expect(recorded.mock.calls).toEqual([])
  })

  it('nor is one gone since it was left midway, taken up there again', async () => {
    const recorded = vi.spyOn(api, 'recordPlay').mockResolvedValue(undefined as never)
    p().playTracks([local(1), local(2)], 0)
    void p().playAt(0, undefined, { from: 90_000 })
    await settle()
    recorded.mockClear()
    refused(1)
    expect(recorded.mock.calls).toEqual([])
  })

  it('among files opened from outside the library: said when its turn comes', () => {
    p().playFiles([pathOf(1), pathOf(2), pathOf(3)])
    report()
    refused(2)
    expect(said()).toEqual([])
    engine.at++
    report()
    expect(said()).toHaveLength(1)
    expect(p().now?.path).toBe(pathOf(3))
  })
})

it('sent elsewhere while it is measured: it starts there, and the song before stays where it was', async () => {
  await playing([1, 2])
  usePlayer.setState({ normalise: true })
  let measured: () => void = () => {}
  vi.spyOn(api, 'localPrepare').mockReturnValueOnce(new Promise((done) => (measured = done)))
  void p().playAt(1)
  vi.mocked(api.player).mockClear()
  p().seek(30_000)
  measured()
  await settle()
  usePlayer.setState({ normalise: false })
  expect(vi.mocked(api.player).mock.calls.map(([sent]) => sent).filter((sent) => sent.type === 'play' || sent.type === 'seek')).toEqual([
    { type: 'play', paths: [pathOf(2)], run: lastRun() },
    { type: 'seek', ms: 30_000 },
  ])
})

it('Next on the last song while it is measured: it waits, and Next goes on from it', async () => {
  await playing([1, 2])
  usePlayer.setState({ normalise: true })
  let measured: () => void = () => {}
  vi.spyOn(api, 'localPrepare').mockReturnValueOnce(new Promise((done) => (measured = done)))
  void p().playAt(1)
  p().step(1)
  await settle()
  measured()
  await settle()
  usePlayer.setState({ normalise: false })
  expect(p()).toMatchObject({ index: 1, playing: false, now: { trackId: 2 } })
})

describe('the run given to the engine is Up next as it stands', () => {
  it('a song dragged up: each song once, then a stop with Repeat off', async () => {
    await playing([1, 2, 3, 4])
    p().moveTo(3, 1)
    for (let n = 0; n < 6; n++) await songEnds()
    expect(heard()).toEqual([1, 4, 2, 3])
    expect(p().playing).toBe(false)
  })

  it('starts without a song removed before it', async () => {
    await playing([1, 2, 3, 4])
    p().dequeue(2)
    await p().playAt(1)
    expect(engine.plays.at(-1)).toEqual([2, 4].map(pathOf))
  })

  it('leaves out a song longer than Skip long songs', async () => {
    usePlayer.setState({ skipLong: 10 })
    p().playTracks([local(1), local(2, 3_600_000), local(3)], 0)
    await settle()
    expect(engine.plays).toEqual([[1, 3].map(pathOf)])
  })

  it('Repeat all goes round in the order shown, one play each', async () => {
    usePlayer.setState({ repeat: 'all' })
    await playing([1, 2, 3])
    p().moveTo(2, 1)
    for (let n = 0; n < 5; n++) await songEnds()
    expect(heard()).toEqual([1, 3, 2, 1, 3, 2])
  })

  it('the same file twice in a row plays twice, not three times', async () => {
    await playing([1, 1, 2])
    const places = [p().index]
    for (let n = 0; n < 2; n++) {
      await songEnds()
      places.push(p().index)
    }
    await songEnds()
    expect(places).toEqual([0, 1, 2])
    expect(heard()).toEqual([1, 1, 2])
  })
})

describe('Volume normalisation measures ahead', () => {
  const prepared = () => vi.mocked(api.localPrepare).mock.calls.map(([paths, , loudness, albums]) => ({ paths, loudness, albums }))
  beforeEach(() => {
    usePlayer.setState({ normalise: true, skipSilence: false })
    vi.spyOn(api, 'localPrepare').mockResolvedValue(undefined as never)
  })
  afterEach(() => usePlayer.setState({ normalise: false }))

  it('the songs of the run, with the album they play in', async () => {
    const onAlbum = (id: number) => ({ ...local(id), artist: 'One Artist', album: 'One Album' })
    p().playTracks([local(1), onAlbum(2), onAlbum(3)], 0)
    await settle()
    expect(prepared()[0]).toEqual({ paths: [1, 2, 3].map(pathOf), loudness: true, albums: [[2, 3].map(pathOf)] })
  })

  it('the files behind a YouTube song, shuffled or not', async () => {
    const video = { ...local(1), ids: { youtube: 'abcdefghijk' } }
    p().playTracks([video, local(2)], 0)
    await settle()
    expect(prepared().at(-1)).toEqual({ paths: [pathOf(2)], loudness: true, albums: [] })
  })

  it('nothing when off', async () => {
    usePlayer.setState({ normalise: false })
    p().playTracks([local(1), local(2)], 0)
    await settle()
    expect(prepared()).toEqual([])
  })
})

it('Previous once the last file opened from outside the library is over: it plays again, and is shown playing', async () => {
  p().playFiles([pathOf(1)])
  report()
  await songEnds()
  expect(p().playing).toBe(false)
  p().step(-1)
  report()
  expect(p()).toMatchObject({ playing: true, now: { path: pathOf(1) } })
  expect(engine.plays).toHaveLength(2)
})

it('a preview that could not be had: Play asks for it again', async () => {
  const preview = vi.spyOn(api, 'playPreview').mockRejectedValueOnce('no network').mockResolvedValue('page')
  p().playTracks([{ ...local(1), ids: { apple: '1' } }], 0)
  void p().playAt(0, 'preview')
  await settle()
  expect(p().playing).toBe(false)
  preview.mockClear()
  p().toggle()
  await settle()
  expect(preview).toHaveBeenCalledOnce()
  expect(p().playing).toBe(true)
})
