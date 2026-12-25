import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { actionOf, bindings, comboLabel, type ActionId } from './keys'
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

describe('shortcuts saved by their key’s place, on AZERTY', () => {
  const AZERTY = new Map(Object.entries({ Backquote: '²', Digit1: '&', Digit4: "'", Minus: ')', Equal: '=', KeyQ: 'a', KeyW: 'z', KeyE: 'e', BracketLeft: '^', BracketRight: '$', KeyA: 'q', KeyS: 's', Semicolon: 'm', Quote: 'ù', Backslash: '*', IntlBackslash: '<', KeyZ: 'w', KeyM: ',', Comma: ';', Period: ':', Slash: '!' }))
  // As v1.3.113 wrote them (Dec 2026): Z, "!", ";" and "^" pressed, "$" with AltGr, and Ctrl Alt Z for everywhere.
  const V12 = {
    defaultsVersion: 12,
    shortcuts: { mute: { keys: 'KeyW' }, karaoke: { keys: 'Slash' }, pip: { keys: 'Ctrl+Comma' }, loop: { keys: 'BracketLeft' }, stop: { keys: 'Ctrl+Alt+BracketRight' }, next: { keys: null }, showApp: { global: 'Ctrl+Alt+KeyW' } },
  }
  beforeEach(() => vi.stubGlobal('navigator', { keyboard: { getLayoutMap: async () => AZERTY } }))
  afterEach(() => vi.unstubAllGlobals())
  const read = async (raw: unknown) => (await firstRead(() => Promise.resolve(raw))).settings.shortcuts
  const shown = (custom: Parameters<typeof bindings>[0], id: ActionId) => comboLabel(bindings(custom)[id].keys!)
  const pressed = (custom: Parameters<typeof bindings>[0], code: string, key: string, ctrlKey = false) =>
    actionOf({ code, key, ctrlKey, altKey: false, shiftKey: false, metaKey: false }, new Map(Object.entries(bindings(custom)).flatMap(([id, b]) => (b.keys ? [[b.keys, id as ActionId] as const] : []))))

  it('keep the key that was pressed, and say so', async () => {
    const custom = await read(V12)
    expect([shown(custom, 'mute'), shown(custom, 'karaoke'), shown(custom, 'pip')]).toEqual(['Z', '!', 'Ctrl ;'])
    expect([pressed(custom, 'KeyW', 'z'), pressed(custom, 'KeyZ', 'w')]).toEqual(['mute', undefined])
    expect([pressed(custom, 'Slash', '!'), pressed(custom, 'Comma', ';', true)]).toEqual(['karaoke', 'pip'])
    // A dead key types nothing, AltGr another mark: still by place. The one for everywhere is held by the name shown.
    expect(pressed(custom, 'BracketLeft', 'Dead')).toBe('loop')
    expect([bindings(custom).stop.keys, bindings(custom).next.keys, bindings(custom).showApp.global]).toEqual(['Ctrl+Alt+BracketRight', null, 'Ctrl+Alt+KeyW'])
  })

  it('are left as written for an older version, and read once', async () => {
    const custom = await read(V12)
    for (const [id, saved] of Object.entries(V12.shortcuts)) expect(custom[id]).toMatchObject(saved)
    expect(await read({ defaultsVersion: 13, shortcuts: custom })).toEqual(custom)
  })

  it('told by what they type since: only a mark this keyboard doesn’t type is still a place', async () => {
    const custom = await read({ defaultsVersion: 13, shortcuts: { mute: { keys: 'KeyW' }, karaoke: { keys: 'Slash' }, pip: { keys: 'Comma' } } })
    expect([shown(custom, 'mute'), shown(custom, 'karaoke'), shown(custom, 'pip')]).toEqual(['W', '!', ','])
    // The same after a sync.
    const take = vi.fn()
    await whenSettingsRead(() => Promise.resolve({ defaultsVersion: 13, shortcuts: { karaoke: { keys: 'Slash' } } }), take)
    expect(shown(take.mock.calls[0][0].shortcuts, 'karaoke')).toBe('!')
  })

  it('are waited for the one time they are told apart, half a second after that', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('navigator', { keyboard: { getLayoutMap: () => new Promise((answer) => setTimeout(answer, 2_000, AZERTY)) } })
      const updated = read(V12)
      const later = read({ ...V12, defaultsVersion: 13 })
      await vi.advanceTimersByTimeAsync(600)
      expect((await later).karaoke).toEqual({ keys: 'Slash' })
      await vi.advanceTimersByTimeAsync(2_000)
      expect(shown(await updated, 'mute')).toBe('Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stay as they are where the browser has no keyboard map, or keeps it', async () => {
    vi.stubGlobal('navigator', {})
    expect(await read(V12)).toEqual(V12.shortcuts)
    vi.stubGlobal('navigator', { keyboard: { getLayoutMap: () => Promise.reject(new Error('refused')) } })
    expect(await read(V12)).toEqual(V12.shortcuts)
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
