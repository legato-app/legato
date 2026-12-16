import { create } from 'zustand'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import type { ProfilesView, ProfileView } from '../../shared/generated'
import { tr } from '../../shared/i18n/i18n'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { saveSessionNow, thawSession } from '../player/session'

/** The avatars' colours to pick from; the first is a new profile's. */
export const PROFILE_COLORS = ['#7cb8ff', '#ff8f8f', '#ffb86b', '#f2d15c', '#7fd88f', '#5fd3d3', '#b49cff', '#ff8fcf'] as const

/** The computer's profiles, once asked (a PC's: a phone has one, and none of this shows). */
export const useProfiles = create<{ view?: ProfilesView; load: () => Promise<void> }>((set) => ({
  // Anything but a list of profiles (a fake backend): none, never a broken top bar.
  load: () => api.profileList().then((view) => set({ view: Array.isArray(view?.profiles) ? view : undefined }), () => {}),
}))

/** The first profile has no name until given one. */
export const profileName = (profile: ProfileView) => profile.name || tr('Me')

/** Another profile: the session saved, then the app starts again on it. */
export function switchProfile(profile: ProfileView) {
  useStore.getState().notify(tr('Switching to {name}…', { name: profileName(profile) }), { kind: 'info' })
  void saveSessionNow()
    .then(() => api.profileSwitch(profile.id))
    .catch((error: unknown) => {
      thawSession()
      notifyError(error)
    })
}

/** The avatar's menu: the open profile, the others to switch to, adding one, removing another (never the first). */
export function profileEntries(view: ProfilesView, actions: { edit: () => void; add: () => void; switchTo: (profile: ProfileView) => void; remove: (profile: ProfileView) => void }): MenuEntry[] {
  const others = view.profiles.filter((profile) => !profile.open)
  // A damaged file is never written over: nothing to change.
  const removable = view.damaged ? [] : others.filter((profile) => profile.id !== 'main')
  return [
    !view.damaged && { label: tr('Edit profile'), onSelect: actions.edit },
    '-',
    ...others.map((profile) => ({ label: tr('Switch to {name}', { name: profileName(profile) }), onSelect: () => actions.switchTo(profile) })),
    '-',
    !view.damaged && { label: tr('Add a profile'), onSelect: actions.add },
    ...removable.map((profile) => ({ label: tr('Remove {name}', { name: profileName(profile) }), onSelect: () => actions.remove(profile) })),
  ]
}
