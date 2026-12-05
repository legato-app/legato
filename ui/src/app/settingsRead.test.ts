import { describe, expect, it, vi } from 'vitest'
import { whenSettingsRead } from './settingsRead'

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
