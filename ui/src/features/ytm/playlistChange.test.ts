import { expect, it } from 'vitest'
import { changeOf, nameOk, type DetailsForm } from './playlistChange'

const was: DetailsForm = { name: 'Road trip', description: 'Windows down', privacy: 'private' }

it('sends only what changed, and nothing when nothing did', () => {
  expect(changeOf(was, { ...was })).toBeNull()
  expect(changeOf(was, { ...was, name: ' Road trip ' })).toBeNull()
  expect(changeOf(was, { ...was, name: ' Night drive ' })).toEqual({ name: 'Night drive' })
  expect(changeOf(was, { ...was, description: '' })).toEqual({ description: '' })
  expect(changeOf(was, { ...was, privacy: 'public' })).toEqual({ privacy: 'public' })
})

it('refuses a name YouTube Music would not take, but never a longer one it already has', () => {
  for (const name of ['', '  ', 'a < b', 'a'.repeat(101)]) {
    expect(nameOk(name)).toBe(false)
    expect(changeOf(was, { ...was, name, privacy: 'public' })).toBeNull()
  }
  const long = { ...was, name: 'a'.repeat(120) }
  expect(changeOf(long, { ...long, privacy: 'unlisted' })).toEqual({ privacy: 'unlisted' })
})
