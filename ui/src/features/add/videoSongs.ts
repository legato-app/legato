import { useStore, type LinkEnd } from '../../app/store'
import { api, type Chapter, type VideoSongs } from '../../shared/api'
import { linkKind } from '../welcome/firstRun'

/** What the user wants of a video that is a list of songs: some of its songs, the video itself as one song, or nothing. */
export type VideoChoice = Chapter[] | 'whole' | 'nothing'

/** A video whose songs are offered (VideoSongsDialog); `choose` closes the window. */
export interface OfferedVideo extends VideoSongs {
  choose: (choice: VideoChoice) => void
}

const PREVIEW_S = 30

/** The part of the video a song's preview plays, in seconds: its first 30, less when the next song comes sooner. */
export function previewOf(songs: readonly Chapter[], index: number): { start: number; end: number } {
  const start = songs[index].startMs / 1000
  const next = songs[index + 1]?.startMs
  return { start, end: Math.min(start + PREVIEW_S, next === undefined ? Infinity : next / 1000) }
}

/** The songs as a list for `importSongList`. Numbered: a first title such as "Name, Title" would read as a table's header. */
export const asList = (songs: readonly Chapter[]) => songs.map((song, index) => `${index + 1}. ${song.title}`).join('\n')

function offer(video: VideoSongs): Promise<VideoChoice> {
  // Another link pasted over an open window: that one is over.
  useStore.getState().videoSongs?.choose('nothing')
  return new Promise((resolve) => {
    const choose = (choice: VideoChoice) => {
      useStore.setState({ videoSongs: undefined })
      resolve(choice)
    }
    useStore.setState({ videoSongs: { ...video, choose } })
  })
}

/**
 * Brings what a pasted link names. A YouTube video that is a list of songs (a mix, a compilation): the ones picked, each
 * found on YouTube, in a playlist named after the video. Any other song, or YouTube not saying: `addSong`, the link as one song.
 */
export async function bringVideo(link: string, addSong: () => Promise<LinkEnd>): Promise<LinkEnd> {
  const video = linkKind(link) === 'youtube' ? await api.videoSongs(link).catch(() => null) : null
  const choice = video ? await offer(video) : 'whole'
  if (!video || choice === 'whole') return addSong()
  if (choice === 'nothing') return 'canceled'
  const end = await useStore.getState().importSongList(video.title, asList(choice), null, link)
  return end === 'canceled' ? end : end ? 'came' : 'lost'
}
