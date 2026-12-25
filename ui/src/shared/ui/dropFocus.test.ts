import type { KeyboardEvent } from 'react'
import { expect, it } from 'vitest'
import { leaveOnKey } from './dropFocus'

/** What the field holds as it is left (its `onBlur` saves that); undefined: still there. */
function left(key: string, isComposing = false) {
  let saved: string | undefined
  const field = { value: 'New name', blur: () => (saved = field.value) }
  leaveOnKey({ key, currentTarget: field, nativeEvent: { isComposing } } as unknown as KeyboardEvent<HTMLInputElement>, 'Old name')
  return saved
}

it('a name being edited is left before its field goes: Enter keeps what was typed, Escape the old one', () => {
  expect(left('Enter')).toBe('New name')
  expect(left('Escape')).toBe('Old name')
  expect(left('a')).toBeUndefined()
  // The Enter that picks a Japanese word.
  expect(left('Enter', true)).toBeUndefined()
})
