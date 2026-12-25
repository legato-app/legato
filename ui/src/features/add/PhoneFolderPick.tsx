import { useEffect, useState } from 'react'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { openAppInfo } from './phoneMic'
import { FOLDER_UNREADABLE, MUSIC_REFUSED, onceAllowed, pickPhoneFolder } from './phoneMusic'

/** Why the phone's songs can't be read: no permission (with Android's app info), or a folder with no path Legato reads. */
export type PhoneProblem = 'refused' | 'unreadable' | null

/**
 * A folder picked in Android's folder picker joins the watched ones (Music on this phone, Settings › Accounts › Local
 * files). run: useWatchedFolders' own, which rescans and refreshes.
 */
export function usePhoneFolderPick(folders: string[], run: (change: () => Promise<unknown>) => Promise<unknown>) {
  const [problem, setProblem] = useState<PhoneProblem>(null)
  useEffect(() => (problem === 'refused' ? onceAllowed(() => setProblem(null)) : undefined), [problem])
  const pick = async () => {
    const picked = await pickPhoneFolder()
    if (picked === 'cancel') return
    if (typeof picked === 'string') return setProblem(picked)
    setProblem(null)
    if (!folders.includes(picked.path)) await run(() => api.setLocalFolders([...folders, picked.path]))
  }
  return { pick, problem, setProblem }
}

/** The label of the picker's button: a second folder is added beside the first. */
export const pickLabel = (folders: string[]) => (folders.length ? tr('Add another folder') : tr('Pick a folder'))

export function PhoneProblemNote({ problem, className = '' }: { problem: PhoneProblem; className?: string }) {
  if (!problem) return null
  return (
    <p role="status" className={`text-xs text-ink ${className}`}>
      {problem === 'unreadable' ? (
        tr(FOLDER_UNREADABLE)
      ) : (
        <>
          {tr(MUSIC_REFUSED)}{' '}
          <button onClick={() => openAppInfo()} className="font-medium underline-offset-2 hover:underline">
            {tr('Open app info')}
          </button>
        </>
      )}
    </p>
  )
}
