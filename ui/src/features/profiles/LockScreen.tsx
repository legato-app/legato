import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { WindowButtons } from '../../app/WindowButtons'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { FIELD } from '../../shared/ui/Field'
import { profileName, useProfiles } from './profiles'
import { Avatar } from './ProfileViews'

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
          <input autoFocus aria-label={tr('Current code')} className={`${FIELD} text-center text-lg! tracking-[0.6em]`} type="password" inputMode="numeric" autoComplete="off" value={code} onChange={(event) => (setWrong(false), setCode(event.target.value.replace(/\D/g, '').slice(0, 4)))} />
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
