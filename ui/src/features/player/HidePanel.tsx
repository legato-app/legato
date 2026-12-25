import { X } from '@phosphor-icons/react'
import { RoundButton } from '../../shared/ui/controls'
import { CaretRight } from '../../shared/ui/directional'

/** Up next's, Lyrics', Related's and the Live Editor's Hide. `underTabs`: Now Playing on the PC, where the panel closes in its place; at the
 *  window's side it folds away, as the caret says. */
export function HidePanel({ label, underTabs, onHide }: { label: string; underTabs: boolean; onHide: () => void }) {
  return (
    <RoundButton label={label} kind="plain" size="sm" onClick={onHide}>
      {underTabs ? <X size={18} /> : <CaretRight size={14} />}
    </RoundButton>
  )
}
