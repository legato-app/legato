import { expect, it, vi } from 'vitest'
import type { ProfilesView, ProfileView } from '../../shared/generated'
import { profileEntries, profileName } from './profiles'

vi.mock('../../app/store', () => ({ useStore: () => undefined }))
vi.mock('../player/session', () => ({ saveSessionNow: () => Promise.resolve(), thawSession: () => {} }))

const profile = (id: string, name: string, open = false): ProfileView => ({ id, name, color: '#7cb8ff', hasCode: false, open })
const view = (damaged = false): ProfilesView => ({ profiles: [profile('main', ''), profile('a', 'Sam', true), profile('b', 'Robin')], damaged, locked: false })
const labels = (of: ProfilesView) => profileEntries(of, { edit: () => {}, add: () => {}, switchTo: () => {} }).flatMap((entry) => (entry ? [entry === '-' ? '-' : entry.label] : []))

it('lists the open profile’s editing, the others to switch to, then adding one', () => {
  expect(labels(view())).toEqual(['Edit profile', '-', 'Switch to Me', 'Switch to Robin', '-', 'Add a profile'])
  // A file that couldn't be read is never written over: switching only.
  expect(labels(view(true))).toEqual(['-', 'Switch to Me', 'Switch to Robin', '-'])
  expect(profileName(profile('main', ''))).toBe('Me')
})

it('switches to the profile picked', () => {
  const switched: string[] = []
  const entries = profileEntries(view(), { edit: () => {}, add: () => {}, switchTo: (picked) => void switched.push(picked.id) })
  for (const entry of entries) if (entry && entry !== '-' && entry.label === 'Switch to Robin') entry.onSelect?.()
  expect(switched).toEqual(['b'])
})
