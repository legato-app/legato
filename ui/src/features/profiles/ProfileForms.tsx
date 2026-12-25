import { useState, type FormEvent } from 'react'
import { notifyError } from '../../app/notifyError'
import { api } from '../../shared/api'
import type { ProfileView } from '../../shared/generated'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { FIELD } from '../../shared/ui/Field'
import { PROFILE_COLORS, profileName, useProfiles } from './profiles'
import { useProfileDialog } from './ProfileViews'

/** The dialog asked for (`useProfileDialog`). */
export function ProfileForms() {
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
            <input autoFocus className={FIELD} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" required value={code} onChange={(event) => (setWrong(false), setCode(event.target.value.replace(/\D/g, '').slice(0, 4)))} />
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
          <input className={FIELD} value={name} maxLength={40} required={adding || edited?.id !== 'main'} onChange={(event) => setName(event.target.value)} />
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
                <input className={FIELD} type="password" inputMode="numeric" autoComplete="off" value={current} onChange={(event) => (setWrong(false), setCurrent(digits(event.target.value)))} />
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-xs text-ink-2">
              {tr('New 4-digit code')}
              <input className={FIELD} type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" value={code} onChange={(event) => setCode(digits(event.target.value))} />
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
