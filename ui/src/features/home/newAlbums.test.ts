import { afterEach, expect, it, vi } from 'vitest'
import { api, type Shelf } from '../../shared/api'
import { cameEmpty, newAlbums } from './newAlbums'

const shelf = (id: string): Shelf => ({ title: id, items: [], more: { id } })

afterEach(() => vi.restoreAllMocks())

it('finds the new albums among the shelves, asked again after a failure but not once Explore came empty', async () => {
  const albums = shelf('FEmusic_new_releases_albums')
  const asked = vi.spyOn(api, 'ytmExplore').mockResolvedValueOnce({ shelves: [shelf('VLPLtrend'), albums] }).mockRejectedValueOnce('offline').mockResolvedValue({ shelves: [] })
  expect([cameEmpty(), await newAlbums(), cameEmpty()]).toEqual([false, albums, false])
  await expect(newAlbums()).rejects.toBe('offline')
  expect(cameEmpty()).toBe(true)
  expect([await newAlbums(), await newAlbums(), await newAlbums()]).toEqual([null, null, null])
  expect(asked).toHaveBeenCalledTimes(3)
})
