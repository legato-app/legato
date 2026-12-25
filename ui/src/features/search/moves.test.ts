import { expect, it, vi } from 'vitest'
import { pressedOnce } from './moves'

it('a held Enter is no second press', () => {
  const press = (key: string, repeat: boolean) => {
    const preventDefault = vi.fn()
    pressedOnce({ key, repeat, preventDefault })
    return preventDefault.mock.calls.length
  }
  expect([press('Enter', true), press('Enter', false), press(' ', true)]).toEqual([1, 0, 0])
})
