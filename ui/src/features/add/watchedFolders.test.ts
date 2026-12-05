import { describe, expect, it, vi } from 'vitest'
import { changeFolders, type FolderScreen } from './watchedFolders'

vi.mock('../../shared/api', () => ({ api: { localFolders: async () => ['/music'] } }))

/** A screen that writes down what happens to it, in order. */
function screen() {
  const seen: string[] = []
  const state: FolderScreen = {
    setBusy: (busy) => void seen.push(`busy ${busy}`),
    setFolders: (folders) => void seen.push(`folders ${folders.join()}`),
    refresh: async () => void seen.push('refresh'),
    setError: (error) => void seen.push(error),
  }
  return { seen, state }
}

describe('a change to the watched folders', () => {
  it('is made, then the folders read back, then the library', async () => {
    const { seen, state } = screen()
    await changeFolders(async () => seen.push('change'), state)
    expect(seen).toEqual(['busy true', 'change', 'folders /music', 'refresh', 'busy false'])
  })

  it('says why it failed and reads nothing again', async () => {
    const { seen, state } = screen()
    await changeFolders(() => Promise.reject(new Error('no such folder')), state)
    expect(seen).toEqual(['busy true', 'Error: no such folder', 'busy false'])
  })
})
