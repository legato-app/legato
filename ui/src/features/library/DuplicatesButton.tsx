import { Copy } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useStore } from '../../app/store'
import { trn } from '../../shared/i18n/i18n'
import { findDuplicates } from './dialogs'
import { duplicateGroups } from './duplicates'

/** Songs page button: shows only when the library has duplicates. */
export function DuplicatesButton() {
  const tracks = useStore((s) => s.tracks)
  const count = useMemo(() => duplicateGroups(tracks).length, [tracks])
  if (!count) return null
  return (
    <button type="button" onClick={() => findDuplicates()} className="flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-xs font-semibold text-ink-2 hover:bg-raised hover:text-ink">
      <Copy size={14} /> {trn(count, '{n} duplicate', '{n} duplicates')}
    </button>
  )
}
