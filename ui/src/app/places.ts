import { useSettings } from './settings'
import { useStore } from './store'

/** The phone's Search tab: its page, the field focused. */
export function openSearch() {
  const { view, go } = useStore.getState()
  leaveLibrary()
  if (view.name !== 'search') go({ name: 'search' })
  document.querySelector<HTMLInputElement>('[data-search]')?.focus()
}

/** The phone's library (the sidebar open wide), shown or left. */
export const showLibrary = (libraryWide: boolean) => useSettings.getState().update({ libraryWide })
export const leaveLibrary = () => useSettings.getState().settings.libraryWide && showLibrary(false)
