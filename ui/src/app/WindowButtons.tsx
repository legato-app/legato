import { CopySimple, Minus, Square, X } from '@phosphor-icons/react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { tr } from '../shared/i18n/i18n'

// Full contrast: grey window buttons were hard to find (user, 2026-10-23).
export const winBtn = 'grid h-9 w-11 phone:size-11 place-items-center rounded-md text-ink transition hover:bg-raised'

/** The frameless window's minimize, maximize and close (none on a phone). */
export function WindowButtons({ onMinimize, className = '' }: { onMinimize: () => void; className?: string }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    const win = getCurrentWindow()
    const check = () => void win.isMaximized().then(setMaximized, () => {})
    check()
    const off = win.onResized(check)
    return () => void off.then((f) => f())
  }, [])
  return (
    <span className={`flex items-center phone:hidden ${className}`}>
      <button className={winBtn} aria-label={tr('Minimize')} title={tr('Minimize')} onClick={onMinimize}>
        <Minus size={16} />
      </button>
      <button className={winBtn} aria-label={maximized ? tr('Restore') : tr('Maximize')} title={maximized ? tr('Restore') : tr('Maximize')} onClick={() => void getCurrentWindow().toggleMaximize()}>
        {maximized ? <CopySimple size={15} /> : <Square size={14} />}
      </button>
      <button className={`${winBtn} hover:bg-danger! hover:text-white!`} aria-label={tr('Close')} title={tr('Close')} onClick={() => void getCurrentWindow().close()}>
        <X size={16} />
      </button>
    </span>
  )
}
