import { describe, expect, it } from 'vitest'
import { accelerator, ACTIONS, actionOf, bindings, comboLabel, comboOf, conflicts, globalCombo, hasModifier, validCombo, type Keys } from './keys'

const press = (code: string, mods: Partial<Keys> = {}): Keys => ({ code, key: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })

describe('combos', () => {
  it('read in a fixed modifier order', () => {
    expect(comboOf(press('ArrowRight', { altKey: true, ctrlKey: true, key: 'ArrowRight' }))).toBe('Ctrl+Alt+ArrowRight')
    expect(comboOf(press('Space', { key: ' ' }))).toBe('Space')
  })

  it('follow what the key types, on any layout', () => {
    const typed = (code: string, key: string, mods: Partial<Keys> = {}) => comboOf(press(code, { key, ctrlKey: true, ...mods }))
    // AZERTY: A where QWERTY has Q, M beside L, the comma where QWERTY has M.
    expect(typed('KeyQ', 'a')).toBe('Ctrl+KeyA')
    expect(typed('Semicolon', 'm')).toBe('Ctrl+KeyM')
    expect(typed('KeyM', ',')).toBe('Ctrl+Comma')
    // Its digits, typed with Shift, and the number pad: by place.
    expect(typed('Digit4', "'", { ctrlKey: false, altKey: true })).toBe('Alt+Digit4')
    expect(typed('NumpadDecimal', '.')).toBe('Ctrl+NumpadDecimal')
    // AltGr types something else, the key stays E.
    expect(typed('KeyE', '€', { altKey: true, keyCode: 69 })).toBe('Ctrl+Alt+KeyE')
    // Cyrillic keys carry a Latin letter, and a dead key types nothing.
    expect(typed('KeyM', 'ь')).toBe('Ctrl+KeyM')
    expect(typed('Comma', 'б')).toBe('Ctrl+Comma')
    expect(typed('BracketLeft', 'Dead')).toBe('Ctrl+BracketLeft')
    // Caps Lock changes nothing.
    expect(typed('KeyS', 'S')).toBe('Ctrl+KeyS')
  })

  it('show the character typed, whatever the key', () => {
    const shown = (code: string, key: string) => comboLabel(comboOf(press(code, { key, ctrlKey: true }))!)
    expect(['KeyM,', 'Semicolonm', 'Period:', 'Semicolonö', 'SemicolonÖ', 'Slash-', 'Comma;'].map((k) => shown(k.slice(0, -1), k.slice(-1)))).toEqual(['Ctrl ,', 'Ctrl M', 'Ctrl :', 'Ctrl Ö', 'Ctrl Ö', 'Ctrl -', 'Ctrl ;'])
    expect(validCombo(comboOf(press('Period', { key: ':', ctrlKey: true })))).toBe(true)
  })

  it('run the action shown, and a mark saved by its place before', () => {
    const bound = new Map([['Ctrl+KeyM', 'mute'], ['Ctrl+Comma', 'settings'], ['Ctrl+Shift+Comma', 'stop']] as const)
    expect(actionOf(press('KeyM', { key: ',', ctrlKey: true }), bound)).toBe('settings')
    expect(actionOf(press('Semicolon', { key: 'm', ctrlKey: true }), bound)).toBe('mute')
    expect(actionOf(press('Comma', { key: ';', ctrlKey: true }), bound)).toBeUndefined()
    expect(actionOf(press('KeyM', { key: '?', ctrlKey: true, shiftKey: true }), new Map([['Ctrl+Shift+KeyM', 'mute']]))).toBeUndefined()
    expect(actionOf(press('Comma', { key: '<', ctrlKey: true, shiftKey: true }), bound)).toBe('stop')
  })

  it('Caps Lock on AZERTY types the comma’s "?": Settings opens all the same', () => {
    const bound = new Map([['Ctrl+Comma', 'settings'], ['Ctrl+IntlBackslash', 'mute']] as const)
    expect(actionOf(press('KeyM', { key: '?', ctrlKey: true, keyCode: 188 }), bound)).toBe('settings')
    // UK's extra key, saved by its place, types a mark another key has on a US keyboard.
    expect(actionOf(press('IntlBackslash', { key: '\\', ctrlKey: true, keyCode: 220 }), bound)).toBe('mute')
  })

  it('a global one is a key the system holds under the same name', () => {
    const held = (code: string, key: string, keyCode: number, mods: Partial<Keys> = {}) => globalCombo(press(code, { key, keyCode, ctrlKey: true, ...mods }))
    expect(held('Semicolon', 'm', 77)).toBe('Ctrl+KeyM')
    expect(held('F9', 'F9', 120)).toBe('Ctrl+F9')
    expect(held('Digit1', '&', 49)).toBe('Ctrl+Digit1')
    expect(held('Comma', ',', 188)).toBe('Ctrl+Comma')
    // With Shift the key types another mark: it is the same key to the system.
    expect(held('Comma', '<', 188, { shiftKey: true })).toBe('Ctrl+Shift+Comma')
    expect(held('Slash', '?', 191, { shiftKey: true })).toBe('Ctrl+Shift+Slash')
    // AZERTY: its comma is the one the system knows, its ";" and ":" are not, nor its dead "^".
    expect(held('KeyM', ',', 188)).toBe('Ctrl+Comma')
    expect([held('Comma', ';', 190), held('Period', ':', 191), held('BracketLeft', 'Dead', 221)]).toEqual([null, null, null])
  })

  it('never a lone modifier or a media key', () => {
    expect(comboOf(press('ControlLeft', { ctrlKey: true }))).toBeNull()
    expect(comboOf(press('MediaPlayPause'))).toBeNull()
    expect(comboOf(press('AudioVolumeUp'))).toBeNull()
  })

  it('read as people say them, and as the OS takes them', () => {
    expect(comboLabel('Ctrl+Alt+ArrowRight')).toBe('Ctrl Alt →')
    expect(comboLabel('Ctrl+KeyS')).toBe('Ctrl S')
    expect(comboLabel('Ctrl+Comma')).toBe('Ctrl ,')
    expect(accelerator('Meta+Shift+KeyK')).toBe('Super+Shift+KeyK')
    expect(hasModifier('Space')).toBe(false)
    expect(hasModifier('Ctrl+Space')).toBe(true)
  })

  it('only well-formed combos come back from saved settings', () => {
    expect(validCombo('Ctrl+Alt+ArrowRight')).toBe(true)
    expect(validCombo('Ctrl+')).toBe(false)
    expect(validCombo('<img onerror>')).toBe(false)
    expect(validCombo(42)).toBe(false)
  })
})

describe('bindings', () => {
  it('user choices over defaults; null removes', () => {
    const b = bindings({ next: { keys: 'Ctrl+KeyN' }, playPause: { global: null } })
    expect(b.next).toEqual({ keys: 'Ctrl+KeyN', global: 'Ctrl+Alt+ArrowRight' })
    expect(b.playPause.global).toBeNull()
    expect(b.showApp.keys).toBeNull()
  })

  it('every default is unique and well formed', () => {
    expect(conflicts(bindings({})).size).toBe(0)
    for (const a of ACTIONS) for (const c of [a.keys, a.global]) if (c) expect(validCombo(c)).toBe(true)
    for (const a of ACTIONS) if (a.global) expect(hasModifier(a.global)).toBe(true)
  })

  it('flags two actions on one combo', () => {
    const c = conflicts(bindings({ mute: { keys: 'Ctrl+KeyS' } }))
    expect([...c].sort()).toEqual(['keys:mute', 'keys:shuffle'])
  })
})
