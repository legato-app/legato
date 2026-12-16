import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState, type FormEvent } from 'react'
import { create } from 'zustand'
import { notifyError } from '../../app/notifyError'
import { WindowButtons } from '../../app/WindowButtons'
import { api } from '../../shared/api'
import type { ProfileView } from '../../shared/generated'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { Dialog } from '../../shared/ui/Dialog'
import { PROFILE_COLORS, profileEntries, profileName, switchProfile, useProfiles } from './profiles'

const field = 'h-9 w-full rounded-md border border-line bg-bg px-3 text-sm'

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

/** Mounted once in App. */
export function ProfileDialogs() {
  const { open: which, removing } = useProfileDialog()
  if (removing) return <RemoveProfile key={removing.id} profile={removing} />
  return which ? <ProfileForm key={which} adding={which === 'add'} /> : null
}

/** Another profile removed, once confirmed with its own code when it has one. */
function RemoveProfile({ profile }: { profile: ProfileView }) {
  const [code, setCode] = useState('')
  const [wrong, setWrong] = useState(false)
  const close = () => useProfileDialog.setState({ removing: undefined })
  const remove = async (event: FormEvent) => {
    event.preventDefault()
    try {
      useProfiles.setState({ view: await api.profileRemove(profile.id, profile.hasCode ? code : null) })
      close()
    } catch (error) {
      if (String(error).includes('Wrong code')) setWrong(true)
      else notifyError(error)
    }
  }
  return (
    <Dialog title={tr('Remove {name}', { name: profileName(profile) })} onClose={close}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void remove(event)}>
        <p className="text-sm text-ink-2">{tr('Their library, likes, history and sign-ins leave this PC. A copy of the library is kept for 30 days.')}</p>
        {profile.hasCode && (
          <label className="flex flex-col gap-1.5 text-xs text-ink-2">
            {tr('Current code')}
            <input autoFocus className={field} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" required value={code} onChange={(event) => (setWrong(false), setCode(event.target.value.replace(/\D/g, '').slice(0, 4)))} />
          </label>
        )}
        {wrong && (
          <p role="alert" className="text-sm text-danger">
            {tr('Wrong code')}
          </p>
        )}
        <Button type="submit" className="self-end">
          {tr('Remove')}
        </Button>
      </form>
    </Dialog>
  )
}

/** A new profile's name and colour; or the open one's, with its code. */
function ProfileForm({ adding }: { adding: boolean }) {
  const open = useProfiles((state) => state.view?.profiles.find((profile) => profile.open))
  const edited = adding ? undefined : open
  const [name, setName] = useState(edited?.name ?? '')
  const [color, setColor] = useState<string>(edited?.color ?? PROFILE_COLORS[0])
  const [current, setCurrent] = useState('')
  const [code, setCode] = useState('')
  const [wrong, setWrong] = useState(false)
  const close = () => useProfileDialog.setState({ open: undefined })
  const save = async (event: FormEvent) => {
    event.preventDefault()
    try {
      if (adding) useProfiles.setState({ view: await api.profileAdd(name, color) })
      else {
        // The code first: a wrong one changes nothing. Untouched fields leave it as it is.
        if (current || code) useProfiles.setState({ view: await api.profileCode(current || null, code || null) })
        useProfiles.setState({ view: await api.profileEdit(name, color) })
      }
      close()
    } catch (error) {
      if (String(error).includes('Wrong code')) setWrong(true)
      else notifyError(error)
    }
  }
  const digits = (value: string) => value.replace(/\D/g, '').slice(0, 4)
  return (
    <Dialog title={adding ? tr('Add a profile') : tr('Edit profile')} onClose={close}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void save(event)}>
        {adding && <p className="text-sm text-ink-2">{tr('Everyone keeps their own library, likes and history. The look, sound, local folders and music servers are shared.')}</p>}
        <label className="flex flex-col gap-1.5 text-xs text-ink-2">
          {tr('Name')}
          <input className={field} value={name} maxLength={40} required={adding || edited?.id !== 'main'} onChange={(event) => setName(event.target.value)} />
        </label>
        <div role="radiogroup" className="flex flex-wrap gap-2">
          {PROFILE_COLORS.map((choice, index) => (
            <button key={choice} type="button" role="radio" aria-checked={color === choice} aria-label={tr('Colour {n}', { n: index + 1 })} className={`size-8 rounded-full ${color === choice ? 'ring-2 ring-ink ring-offset-2 ring-offset-panel' : ''}`} style={{ background: choice }} onClick={() => setColor(choice)} />
          ))}
        </div>
        {edited && (
          <>
            {edited.hasCode && (
              <label className="flex flex-col gap-1.5 text-xs text-ink-2">
                {tr('Current code')}
                <input className={field} type="password" inputMode="numeric" autoComplete="off" value={current} onChange={(event) => (setWrong(false), setCurrent(digits(event.target.value)))} />
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-xs text-ink-2">
              {tr('New 4-digit code')}
              <input className={field} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" value={code} onChange={(event) => setCode(digits(event.target.value))} />
              {tr('Current code alone: the code is removed. A code is a lock against mistakes, not protection.')}
            </label>
            {wrong && (
              <p role="alert" className="text-sm text-danger">
                {tr('Wrong code')}
              </p>
            )}
          </>
        )}
        <Button type="submit" className="self-end">
          {adding ? tr('Add') : tr('Save')}
        </Button>
      </form>
    </Dialog>
  )
}

/** Before anything of a locked profile shows: its code, or another profile. */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { view, load } = useProfiles()
  const [code, setCode] = useState('')
  const [wrong, setWrong] = useState(false)
  const [checking, setChecking] = useState(false)
  useEffect(() => void load(), [load])
  const open = view?.profiles.find((profile) => profile.open)
  if (!view || !open) return null
  // The answer to a wrong code comes after a pause: no second try queues behind it.
  const ready = code.length === 4 && !checking
  const unlock = (value: string) => {
    setChecking(true)
    return api
      .profileUnlock(value)
      .then((right) => {
        if (right) return onUnlock()
        setWrong(true)
        setCode('')
      }, notifyError)
      .finally(() => setChecking(false))
  }
  return (
    <main data-tauri-drag-region className="fixed inset-0 grid place-items-center bg-bg p-6 text-ink">
      {/* The window has no frame, and the top bar isn't there. No picture in picture from a locked profile. */}
      <WindowButtons onMinimize={() => void getCurrentWindow().minimize()} className="fixed top-0 end-0" />
      <div className="flex w-72 flex-col items-center gap-5">
        <Avatar profile={open} size={72} />
        <h1 className="text-center text-xl font-bold">{tr('Enter the code for {name}', { name: profileName(open) })}</h1>
        <form
          className="flex w-full flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (ready) void unlock(code)
          }}
        >
          <input autoFocus aria-label={tr('Current code')} className={`${field} text-center text-lg tracking-[0.6em]`} type="password" inputMode="numeric" autoComplete="off" value={code} onChange={(event) => (setWrong(false), setCode(event.target.value.replace(/\D/g, '').slice(0, 4)))} />
          {wrong && (
            <p role="alert" className="text-center text-sm text-danger">
              {tr('Wrong code')}
            </p>
          )}
          <Button type="submit" disabled={!ready}>
            {tr('Unlock')}
          </Button>
        </form>
        <div className="flex flex-col items-center gap-2">
          {view.profiles
            .filter((profile) => !profile.open)
            .map((profile) => (
              <Button key={profile.id} variant="ghost" onClick={() => void api.profileSwitch(profile.id).catch(notifyError)}>
                {tr('Switch to {name}', { name: profileName(profile) })}
              </Button>
            ))}
        </div>
      </div>
    </main>
  )
}
