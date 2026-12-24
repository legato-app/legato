import { describe, expect, it } from 'vitest'
import { holds, playingFrom, removalHere, rowsHolding } from './holding'

describe('own playlists holding the playing song', () => {
  const lists = [{ id: 1, name: 'Music', custom: true }, { id: 2, name: 'Other', custom: true }, { id: 3, name: 'Music', custom: false }]
  const orders = { 1: [7, 8], 2: [9], 3: [7] }

  it('knows which playlist holds it', () => {
    expect([holds(orders, 1, 7), holds(orders, 2, 7), holds(orders, 99, 7)]).toEqual([true, false, false])
  })

  it('names the own playlist the queue plays from, only while it still holds the song', () => {
    expect(playingFrom(lists, orders, 'Music', 7)?.id).toBe(1)
    expect(playingFrom(lists, orders, 'Music', 9)).toBeUndefined()
    expect(playingFrom(lists, orders, undefined, 7)).toBeUndefined()
    expect(playingFrom(lists, orders, 'Other', 7)).toBeUndefined()
  })
})

describe('Remove from this playlist', () => {
  it('is offered on an own playlist however it is sorted or searched: by row in its own order, else by song', () => {
    expect(removalHere({ custom: true }, 7, 3)).toEqual({ row: 3 })
    expect(removalHere({ custom: true }, 7)).toBe('song')
  })

  it('takes out of an imported playlist only the songs added here', () => {
    expect(removalHere({ custom: false, added: [7] }, 7)).toBe('song')
    expect(removalHere({ custom: false, added: [7] }, 8)).toBeUndefined()
    expect(removalHere({ custom: false }, 7)).toBeUndefined()
    expect(removalHere(undefined, 7, 0)).toBeUndefined()
  })

  it('finds every row holding the chosen songs', () => {
    expect(rowsHolding([7, 8, 7, 9], [7, 9])).toEqual([[0, 7], [2, 7], [3, 9]])
    expect(rowsHolding([7], [])).toEqual([])
  })
})
