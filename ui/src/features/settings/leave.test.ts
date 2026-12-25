import { afterEach, describe, expect, it, vi } from 'vitest'
import type { View } from '../../app/store'
import { escapeLeaves, leaveSettings } from './leave'

const store = vi.hoisted(() => ({ back: [] as unknown[], go: vi.fn(), goBack: vi.fn() }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => store, setState: (patch: object) => Object.assign(store, patch) } }))
afterEach(() => vi.clearAllMocks())

const from = (...back: View[]) => {
  store.back = back
  leaveSettings()
}

describe('leaving Settings', () => {
  it('goes back to the page one came from, past the sections an older version kept', () => {
    const album: View = { name: 'album', album: 'Low Tide Radio', artist: 'Halden Marsh' }
    from({ name: 'home' }, album, { name: 'settings', section: 'general' }, { name: 'settings', section: 'player' })
    expect(store.back).toEqual([{ name: 'home' }, album])
    expect(store.goBack).toHaveBeenCalledOnce()
    expect(store.go).not.toHaveBeenCalled()
  })

  it('goes Home when the app opened on Settings', () => {
    from({ name: 'settings', section: 'general' })
    expect(store.go).toHaveBeenCalledWith({ name: 'home' })
    expect(store.goBack).not.toHaveBeenCalled()
  })
})

describe('Escape', () => {
  const escape = { key: 'Escape', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, isComposing: false }
  const free = { typing: false, recording: false, covered: false }

  it('leaves Settings, alone', () => {
    expect(escapeLeaves(escape, free)).toBe(true)
    expect(escapeLeaves({ ...escape, key: 'Enter' }, free)).toBe(false)
    for (const held of ['ctrlKey', 'altKey', 'shiftKey', 'metaKey', 'isComposing']) expect(escapeLeaves({ ...escape, [held]: true }, free), held).toBe(false)
  })

  it('is left to a text field, a shortcut being recorded, and what is open over the page', () => {
    for (const taken of ['typing', 'recording', 'covered']) expect(escapeLeaves(escape, { ...free, [taken]: true }), taken).toBe(false)
  })
})
