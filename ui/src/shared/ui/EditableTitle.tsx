import { useState } from 'react'
import { tr } from '../i18n/i18n'
import { leaveOnKey } from './dropFocus'

/** A page's name, clicked to rename it. Saves on Enter / blur, Escape cancels. */
export function EditableTitle({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft === null)
    return (
      <button onClick={() => setDraft(name)} title={tr('Rename')} className="max-w-full text-start hover:underline hover:decoration-line">
        {name}
      </button>
    )
  const save = (text: string) => {
    const typed = text.trim()
    if (typed && typed !== name) onRename(typed)
    setDraft(null)
  }
  return <input autoFocus value={draft} maxLength={100} aria-label={tr('Playlist name')} onChange={(e) => setDraft(e.target.value)} onBlur={(e) => save(e.target.value)} onKeyDown={(e) => leaveOnKey(e, name)} className="w-full bg-transparent outline-none" />
}
