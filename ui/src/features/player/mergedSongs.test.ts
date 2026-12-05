import { afterEach, expect, it, vi } from 'vitest'
import { followMerged, followMergedSongs, forgetSongs } from './mergedSongs'

const point = (ms: number, at: number) => ({ ms, at })

it('moves what is kept for a song that was folded into another to the song that is kept', () => {
  const map = { 't:1': point(100_000, 5), 'yt:abc': point(1, 1), 't:9': point(7, 7) }
  expect(followMerged(map, [[1, 2]], () => false)).toEqual({ 't:2': point(100_000, 5), 'yt:abc': point(1, 1), 't:9': point(7, 7) })
  // Nothing to move: the same map is not rebuilt.
  expect(followMerged(map, [[3, 4]], () => false)).toBeNull()
  expect(followMerged(map, [], () => false)).toBeNull()
  expect(followMerged(map, [[1, 1]], () => false)).toBeNull()
})

it('keeps the kept song’s own entry unless the one that moved is the newer', () => {
  const map = { 't:1': point(10, 9), 't:2': point(20, 3) }
  expect(followMerged(map, [[1, 2]], () => false)).toEqual({ 't:2': point(20, 3) })
  expect(followMerged(map, [[1, 2]], (kept, moved) => moved.at > kept.at)).toEqual({ 't:2': point(10, 9) })
  const newerKept = { 't:1': point(10, 1), 't:2': point(20, 3) }
  expect(followMerged(newerKept, [[1, 2]], (kept, moved) => moved.at > kept.at)).toEqual({ 't:2': point(20, 3) })
})

it('follows several pairs at once, each already pointing at the song that is kept', () => {
  const map = { 't:1': 1.5, 't:2': 2 }
  expect(followMerged(map, [[1, 3], [2, 3]], () => false)).toEqual({ 't:3': 1.5 })
})

const fake = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data }
}

afterEach(() => vi.unstubAllGlobals())

it('rewrites the resume points and the books’ speeds once, and leaves older settings as they are when nothing was merged', () => {
  const storage = fake()
  vi.stubGlobal('localStorage', storage)
  storage.setItem('legato.resume', JSON.stringify({ 't:1': point(3_600_000, 10), 't:5': point(1, 1) }))
  storage.setItem('legato.bookSpeed', JSON.stringify({ 't:1': 1.5 }))
  followMergedSongs([])
  expect(JSON.parse(storage.data.get('legato.resume')!)).toEqual({ 't:1': point(3_600_000, 10), 't:5': point(1, 1) })
  followMergedSongs([[1, 2]])
  expect(JSON.parse(storage.data.get('legato.resume')!)).toEqual({ 't:2': point(3_600_000, 10), 't:5': point(1, 1) })
  expect(JSON.parse(storage.data.get('legato.bookSpeed')!)).toEqual({ 't:2': 1.5 })
  // Twice is the same: the old key is gone.
  followMergedSongs([[1, 2]])
  expect(JSON.parse(storage.data.get('legato.bookSpeed')!)).toEqual({ 't:2': 1.5 })
})

it('forgets a removed song’s resume point and speed, and no other’s', () => {
  const storage = fake()
  vi.stubGlobal('localStorage', storage)
  storage.setItem('legato.resume', JSON.stringify({ 't:1': point(1, 1), 't:2': point(2, 2) }))
  storage.setItem('legato.bookSpeed', JSON.stringify({ 't:1': 1.5 }))
  forgetSongs([1, 3])
  expect(JSON.parse(storage.data.get('legato.resume')!)).toEqual({ 't:2': point(2, 2) })
  expect(JSON.parse(storage.data.get('legato.bookSpeed')!)).toEqual({})
})

it('opens a settings file written before there was anything to follow, and one that is not even an object', () => {
  const storage = fake()
  vi.stubGlobal('localStorage', storage)
  followMergedSongs([[1, 2]])
  expect(storage.data.size).toBe(0)
  storage.setItem('legato.resume', '"junk"')
  followMergedSongs([[1, 2]])
  expect(storage.data.get('legato.resume')).toBe('"junk"')
})
