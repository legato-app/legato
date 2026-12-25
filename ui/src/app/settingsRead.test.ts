import { describe, expect, it, vi } from 'vitest'
import { firstRead, savingOverRead, whenSettingsRead } from './settingsRead'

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

describe('settings an older version saved', () => {
  const updated = async (raw: unknown) => (await firstRead(() => Promise.resolve(raw))).updated

  it('are told apart, to be saved once with this version’s defaults', async () => {
    expect(await updated({ defaultsVersion: 12 })).toBe(true)
    const { settings } = await firstRead(() => Promise.resolve({ defaultsVersion: 12 }))
    expect(await updated(settings)).toBe(false)
  })

  it('are neither a first launch’s nor a failed read’s: nothing to save', async () => {
    expect(await updated(null)).toBe(false)
    expect((await firstRead(() => Promise.reject(new Error('the library is busy')))).updated).toBe(false)
  })
})

describe('a change made after the first read', () => {
  const failed = () => firstRead(() => Promise.reject(new Error('the library is busy')))

  it('is not written when that read failed: the defaults would replace the user’s file', async () => {
    const [say, write] = [vi.fn(), vi.fn()]
    const save = savingOverRead(say)
    const { read } = await failed()
    save(read, write)
    save(read, write)
    expect(write).not.toHaveBeenCalled()
    expect(say).toHaveBeenCalledOnce()
  })

  it('is written when it succeeded, a first launch with nothing saved included, with nothing to say', async () => {
    const [say, write] = [vi.fn(), vi.fn()]
    const { read } = await firstRead(() => Promise.resolve(null))
    savingOverRead(say)(read, write)
    expect(write).toHaveBeenCalledOnce()
    expect(say).not.toHaveBeenCalled()
  })

  it('says nothing before the first read is over, nor once a later read succeeded', () => {
    const [say, write] = [vi.fn(), vi.fn()]
    const save = savingOverRead(say)
    save(null, write)
    expect(write).not.toHaveBeenCalled()
    save(true, write)
    expect(write).toHaveBeenCalledOnce()
    expect(say).not.toHaveBeenCalled()
  })
})
