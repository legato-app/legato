import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('./live'), async (real) => ({ ...(await real()), setKnownLoudness: vi.fn(), onYoutubeLoudness: vi.fn() }))
vi.mock(import('../../shared/api'), async (real) => {
  const { api, ...rest } = await real()
  return { ...rest, api: { ...api, keepLoudness: vi.fn(async () => {}) } }
})

const { levelledBy, rememberLoudness, startLoudness, usualLoudness } = await import('./loudness')
const { onYoutubeLoudness, setKnownLoudness, useLive } = await import('./live')
const { usePlayer } = await import('./store')
const { api } = await import('../../shared/api')

const video = (id: string) => ({ via: 'youtube', youtubeId: id, title: id, artist: '' }) as never
let clock = 0
vi.spyOn(performance, 'now').mockImplementation(() => clock)
const hear = (seconds: number, lufs: number) => {
  for (let i = 0; i < seconds * 10; i++) {
    clock += 100
    useLive.setState({ levels: { fast: lufs, momentary: lufs, short: lufs, peak: 0.5, gain: 0 } })
  }
}
let stop = () => {}
afterEach(() => stop())

describe('how loud YouTube songs are known to be', () => {
  it('keeps what an older version measured, a figure per video', () => {
    rememberLoudness('quietvideo1', -20.04)
    expect(levelledBy('quietvideo1', [])).toBe(-20)
    expect(levelledBy('nobodyknows', [])).toBeNull()
    rememberLoudness('silentvideo', -90)
    expect(levelledBy('silentvideo', [])).toBeNull()
  })

  it('gives the videos of an album played in order one loudness, once all are known', () => {
    rememberLoudness('albumsong01', -8)
    rememberLoudness('albumsong02', -18)
    const album = ['albumsong01', 'albumsong02']
    expect(levelledBy('albumsong01', album)).toBe(levelledBy('albumsong02', album))
    expect(levelledBy('albumsong01', album)).toBeCloseTo(-10.6, 1)
    expect(levelledBy('albumsong01', [...album, 'notheardyet'])).toBe(-8)
    expect(levelledBy('albumsong01', [...album, undefined])).toBe(-8)
  })

  it('measures a video over its play, and knows it from the next one', () => {
    usePlayer.setState({ now: video('measured001'), playing: true, durationMs: 60_000 })
    stop = startLoudness(() => true)
    expect(setKnownLoudness).toHaveBeenLastCalledWith(null, null)
    hear(40, -22)
    usePlayer.setState({ now: video('other000001') })
    expect(levelledBy('measured001', [])).toBe(-22)
    // Skipped after 10 s: not kept.
    hear(10, -30)
    usePlayer.setState({ now: video('measured001') })
    expect(levelledBy('other000001', [])).toBeNull()
    expect(setKnownLoudness).toHaveBeenLastCalledWith({ video: 'measured001', lufs: -22 }, null)
  })

  it("YouTube's own figure wins over what was heard", () => {
    usePlayer.setState({ now: video('figured0001'), playing: true, durationMs: 60_000 })
    stop = startLoudness(() => true)
    vi.mocked(onYoutubeLoudness).mock.lastCall![0]!({ video: 'figured0001', lufs: -9 })
    hear(50, -15)
    usePlayer.setState({ now: video('other000002') })
    expect(levelledBy('figured0001', [])).toBe(-9)
  })

  it('knows how loud videos usually are once enough of them are known', () => {
    expect(usualLoudness()).toBeNull()
    for (let i = 0; i < 40; i++) rememberLoudness(`usualvideo${i}`, i < 30 ? -9 : -25)
    expect(usualLoudness()).toBe(-9)
  })

  it("keeps a server song heard through, never a radio station nor an edited play", () => {
    const server = (path: string) => ({ via: 'server', path, title: path, artist: '' }) as never
    let untouched = true
    usePlayer.setState({ now: server('server:s1:a'), playing: true, durationMs: 60_000 })
    stop = startLoudness(() => untouched)
    hear(50, -12)
    usePlayer.setState({ now: server('server:radio:https://a.example/') })
    expect(api.keepLoudness).toHaveBeenCalledExactlyOnceWith('server:s1:a', -12, 0.5)
    hear(50, -12)
    untouched = false
    usePlayer.setState({ now: server('server:s1:b') })
    hear(50, -12)
    usePlayer.setState({ now: undefined })
    expect(api.keepLoudness).toHaveBeenCalledTimes(1)
  })
})
