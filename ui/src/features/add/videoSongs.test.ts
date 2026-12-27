import { beforeEach, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type VideoSongs } from '../../shared/api'
import { asList, bringVideo, previewOf } from './videoSongs'

const LINK = 'https://www.youtube.com/watch?v=abcdefghijk&list=RDabcdefghijk&start_radio=1&t=1490s'
const video: VideoSongs = {
  videoId: 'abcdefghijk',
  title: 'a quiet playlist',
  songs: [
    { startMs: 0, title: 'north light - lanterns' },
    { startMs: 104_000, title: 'night, slow river - paper boats' },
    { startMs: 124_000, title: 'HUM' },
  ],
}
const importSongList = vi.fn(async (): Promise<boolean | 'canceled'> => true)
const addSong = vi.fn(async () => 'came' as const)
const offered = () => vi.waitUntil(() => useStore.getState().videoSongs)

beforeEach(() => {
  vi.restoreAllMocks()
  importSongList.mockClear().mockResolvedValue(true)
  addSong.mockClear()
  useStore.setState({ videoSongs: undefined, importSongList })
})

it('previews 30 seconds of a song, less when the next one comes sooner', () => {
  expect(previewOf(video.songs, 0)).toEqual({ start: 0, end: 30 })
  expect(previewOf(video.songs, 1)).toEqual({ start: 104, end: 124 })
  expect(previewOf(video.songs, 2)).toEqual({ start: 124, end: 154 })
})

it('offers the songs of a video that is a list, and imports the ones picked only', async () => {
  const asked = vi.spyOn(api, 'videoSongs').mockResolvedValue(video)
  const end = bringVideo(LINK, addSong)
  const { choose, songs, title } = (await offered())!
  expect(asked).toHaveBeenCalledExactlyOnceWith(LINK)
  expect([title, songs]).toEqual([video.title, video.songs])
  choose([songs[0], songs[2]])
  expect(await end).toBe('came')
  expect(importSongList).toHaveBeenCalledExactlyOnceWith('a quiet playlist', '1. north light - lanterns\n2. HUM', null, LINK)
  expect(addSong).not.toHaveBeenCalled()
  expect(useStore.getState().videoSongs).toBeUndefined()
})

it('adds the video as one song when asked to, and nothing when the window is closed', async () => {
  vi.spyOn(api, 'videoSongs').mockResolvedValue(video)
  const whole = bringVideo(LINK, addSong)
  ;(await offered())!.choose('whole')
  expect(await whole).toBe('came')
  expect(addSong).toHaveBeenCalledOnce()
  const closed = bringVideo(LINK, addSong)
  ;(await offered())!.choose('nothing')
  expect(await closed).toBe('canceled')
  expect(addSong).toHaveBeenCalledOnce()
  expect(importSongList).not.toHaveBeenCalled()
})

it('adds a video that is no list, or that YouTube says nothing of, as before', async () => {
  const asked = vi.spyOn(api, 'videoSongs').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('refused'))
  expect(await bringVideo(LINK, addSong)).toBe('came')
  expect(await bringVideo(LINK, addSong)).toBe('came')
  // Another service's song: YouTube is not asked.
  expect(await bringVideo('https://soundcloud.com/lanterns/north-light', addSong)).toBe('came')
  expect(asked).toHaveBeenCalledTimes(2)
  expect(addSong).toHaveBeenCalledTimes(3)
  expect(useStore.getState().videoSongs).toBeUndefined()
})

it('closes the window of a first video when another one is pasted', async () => {
  vi.spyOn(api, 'videoSongs').mockResolvedValue(video)
  const first = bringVideo(LINK, addSong)
  await offered()
  const second = bringVideo(LINK, addSong)
  expect(await first).toBe('canceled')
  useStore.getState().videoSongs!.choose('nothing')
  expect(await second).toBe('canceled')
})

it('says how the import ended', async () => {
  vi.spyOn(api, 'videoSongs').mockResolvedValue(video)
  for (const [answer, said] of [[false, 'lost'], ['canceled', 'canceled']] as const) {
    importSongList.mockResolvedValueOnce(answer)
    const end = bringVideo(LINK, addSong)
    ;(await offered())!.choose(video.songs)
    expect(await end).toBe(said)
  }
})

it('numbers the list, so that no title is read as a table’s header', () => {
  expect(asList([{ startMs: 0, title: 'Name, Title' }])).toBe('1. Name, Title')
})
