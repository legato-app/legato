import { describe, expect, it, vi } from 'vitest'
import { firstRead, whenSettingsRead, writeIfRead } from './settingsRead'

describe('reading the settings again', () => {
  it('hands nothing when the read fails, so nothing changes and no list is sent', async () => {
    const take = vi.fn()
    await whenSettingsRead(() => Promise.reject(new Error('the library is busy')), take)
    expect(take).not.toHaveBeenCalled()
  })

  it('hands what was saved, checked', async () => {
    const take = vi.fn()
    await whenSettingsRead(() => Promise.resolve({ keepOverMobileData: true, zoom: 'wide' }), take)
    expect(take).toHaveBeenCalledWith(expect.objectContaining({ keepOverMobileData: true, zoom: expect.any(Number) }))
  })
})

describe('a change made after the first read', () => {
  it('is not written when that read failed: the defaults would replace the user’s file', async () => {
    const write = vi.fn()
    const { read } = await firstRead(() => Promise.reject(new Error('the library is busy')))
    writeIfRead(read, write)
    expect(write).not.toHaveBeenCalled()
  })

  it('is written when it succeeded, a first launch with nothing saved included', async () => {
    const write = vi.fn()
    const { read } = await firstRead(() => Promise.resolve(null))
    writeIfRead(read, write)
    expect(write).toHaveBeenCalledOnce()
  })
})
