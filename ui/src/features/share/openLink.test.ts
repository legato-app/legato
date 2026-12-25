import { afterEach, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { openLink } from './openLink'

afterEach(() => vi.restoreAllMocks())

it('imports a YouTube playlist’s link whole, and adds a video’s as one song', () => {
  const importLink = vi.fn(() => Promise.resolve('came' as const))
  const addLink = vi.fn(() => Promise.resolve(undefined))
  vi.spyOn(useStore, 'getState').mockReturnValue({ ...useStore.getState(), importLink, addLink })
  const list = 'https://music.youtube.com/playlist?list=PLabc-1_2'
  const song = 'https://www.youtube.com/watch?v=5NV6Rdv1a3I&list=PLabc-1_2'
  openLink(list)
  openLink(song)
  expect(importLink).toHaveBeenCalledExactlyOnceWith(list, 'youtubeList')
  expect(addLink).toHaveBeenCalledExactlyOnceWith(song)
})
