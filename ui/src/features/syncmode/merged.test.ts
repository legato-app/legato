import { describe, expect, it } from 'vitest'
import { mergedText, syncedText } from './merged'

const none = { playlists: 0, deleted: 0, songs: 0, removed: 0, plays: 0, edits: 0, settings: 0 }

describe('sync summary', () => {
  it('says nothing when nothing came', () => {
    expect(mergedText(none)).toBeNull()
  })

  it('names what came, counts in words', () => {
    expect(mergedText({ ...none, playlists: 1, plays: 12, deleted: 1, removed: 2 })).toBe('From your other device: 1 playlist, 3 deletions, 12 listens')
  })

  it('tells a sync asked for what came, or that nothing did', () => {
    expect(syncedText(none, 'Up to date')).toBe('Up to date')
    expect(syncedText({ ...none, songs: 2 }, 'Up to date')).toBe('From your other device: 2 songs')
  })
})
