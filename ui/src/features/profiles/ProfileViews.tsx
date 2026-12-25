import { useEffect } from 'react'
import { create } from 'zustand'
import { PageBoundary } from '../../app/PageBoundary'
import { ProfileForms } from '../../app/pages'
import type { ProfileView } from '../../shared/generated'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { profileEntries, profileName, switchProfile, useProfiles } from './profiles'

/** A profile's initial on its colour. */
export function Avatar({ profile, size = 28 }: { profile: ProfileView; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full font-bold text-black" style={{ width: size, height: size, background: profile.color, fontSize: size * 0.45 }}>
      {[...profileName(profile)][0]?.toLocaleUpperCase()}
    </span>
  )
}

/** The dialog open: adding a profile, editing the open one, or removing another. */
export const useProfileDialog = create<{ open?: 'add' | 'edit'; removing?: ProfileView }>(() => ({}))

/** At the end of the top bar, once there are several profiles. */
export function ProfileButton() {
  const { view, load } = useProfiles()
  useEffect(() => void load(), [load])
  const open = view?.profiles.find((profile) => profile.open)
  if (!view || !open || view.profiles.length < 2) return null
  const actions = { edit: () => useProfileDialog.setState({ open: 'edit' }), add: () => useProfileDialog.setState({ open: 'add' }), switchTo: switchProfile, remove: (profile: ProfileView) => useProfileDialog.setState({ removing: profile }) }
  return (
    <button className="grid size-9 place-items-center rounded-full hover:bg-raised" aria-label={profileName(open)} title={profileName(open)} onClick={(event) => openMenu(event, profileEntries(view, actions), { place: 'below' })} onContextMenu={onMenu(() => profileEntries(view, actions))}>
      <Avatar profile={open} />
    </button>
  )
}

/** Mounted once in App; the forms load on first use. */
export function ProfileDialogs() {
  const asked = useProfileDialog((state) => !!(state.open || state.removing))
  return (
    asked && (
      <PageBoundary fallback={null}>
        <ProfileForms />
      </PageBoundary>
    )
  )
}
