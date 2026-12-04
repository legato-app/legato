import { useEffect, useState } from 'react'
import { api, type CountedFolder } from '../../shared/api'
import { baseName } from '../../shared/files'
import { tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'

// Windows' paths: either separator, any case. A trailing separator never counts.
const spelled = (path: string) => {
  const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^([a-z]:|\/\/)/i.test(slashed) ? slashed.toLowerCase() : slashed
}

/** Is `folder` a watched one, or inside one? */
export const heldBy = (folder: string, watched: string[]) => watched.some((held) => `${spelled(folder)}/`.startsWith(`${spelled(held)}/`))

// One walk of the disk per session, shared by every page that offers the folders; a failed one is asked again.
let counting: Promise<CountedFolder[]> | undefined
export const countedFolders = () =>
  (counting ??= api.countSongs().catch(() => {
    counting = undefined
    return []
  }))

/** The folders offered, each with its song count; an empty or missing one is greyed. */
export function FoundRows({ found, ticked, onTick }: { found: CountedFolder[]; ticked: string[]; onTick: (ticked: string[]) => void }) {
  return (
    <ul className="flex flex-col gap-1">
      {found.map(({ path, songs, more }) => (
        <li key={path}>
          <label title={path} className="flex items-center gap-2 text-[0.8125rem] has-disabled:text-ink-3">
            <input type="checkbox" className="size-3.5 accent-ink" disabled={!songs && !more} checked={ticked.includes(path)} onChange={(e) => onTick(e.target.checked ? [...ticked, path] : ticked.filter((other) => other !== path))} />
            <span className="truncate">
              {baseName(path)} — {more ? trn(songs, '{n}+ song', '{n}+ songs') : trn(songs, '{n} song', '{n} songs')}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** The Music and Downloads folders not watched yet, counted before anything is added: AddFolder and Settings. */
export function FoundFolders({ watched, busy, onAdd, className = '' }: { watched: string[]; busy: boolean; onAdd: (folders: string[]) => void; className?: string }) {
  const [counted, setCounted] = useState<CountedFolder[]>([])
  const [ticked, setTicked] = useState<string[]>([])
  useEffect(() => void countedFolders().then(setCounted), [])
  const found = counted.filter((folder) => !heldBy(folder.path, watched))
  if (!found.length) return null
  const chosen = found.map((folder) => folder.path).filter((path) => ticked.includes(path))
  return (
    <div className={`flex flex-col items-start gap-1.5 ${className}`}>
      <FoundRows found={found} ticked={ticked} onTick={setTicked} />
      <Button disabled={busy || !chosen.length} onClick={() => onAdd(chosen)}>
        {tr('Add')}
      </Button>
    </div>
  )
}
