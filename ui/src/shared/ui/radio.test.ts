import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLang } from '../i18n/i18n'
import { isTabStop, radioArrows, radioTarget } from './radio'

// A group of three radios, an arrow pressed on the first, the document with or without the living-room mode's class.
function press(livingRoom: boolean) {
  vi.stubGlobal('document', { documentElement: { classList: { contains: (name: string) => livingRoom && name === 'living-room' } } })
  const radios = [0, 1, 2].map(() => ({ focus: vi.fn(), click: vi.fn() }))
  const preventDefault = vi.fn()
  radioArrows({ key: 'ArrowRight', target: radios[0], currentTarget: { querySelectorAll: () => radios }, preventDefault } as unknown as Parameters<typeof radioArrows>[0])
  return { picked: radios[1].click.mock.calls.length, taken: preventDefault.mock.calls.length }
}

describe('radio arrows', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('picks with an arrow, but leaves the key alone in living-room mode', () => {
    expect(press(false)).toEqual({ picked: 1, taken: 1 })
    expect(press(true)).toEqual({ picked: 0, taken: 0 })
  })

  it('picks the one before or after, round the ends', () => {
    expect(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].map((key) => radioTarget(key, 1, 3))).toEqual([2, 2, 0, 0])
    expect([radioTarget('ArrowRight', 2, 3), radioTarget('ArrowLeft', 0, 3)]).toEqual([0, 2])
    expect([radioTarget('a', 1, 3), radioTarget('ArrowRight', -1, 3)]).toEqual([null, null])
  })

  it('keeps one Tab stop: the picked radio, or the first when none is', () => {
    const stops = (picked: number) => [0, 1, 2].map((at) => isTabStop(at, picked))
    expect(stops(1)).toEqual([false, true, false])
    expect(stops(-1)).toEqual([true, false, false])
  })

  it('turns left and right round right to left', () => {
    useLang.setState({ lang: 'ar' })
    expect(['ArrowRight', 'ArrowLeft', 'ArrowDown'].map((key) => radioTarget(key, 1, 3))).toEqual([0, 2, 2])
    useLang.setState({ lang: 'en' })
  })
})
