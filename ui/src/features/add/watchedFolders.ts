import { api } from '../../shared/api'

/** What a screen showing the watched music folders hands in. */
export type FolderScreen = {
  setBusy: (busy: boolean) => void
  setFolders: (folders: string[]) => void
  refresh: () => Promise<void>
  setError: (error: string) => void
}

/** A change to the watched music folders, or a rescan: made, then the list read back, then the library. */
export async function changeFolders(change: () => Promise<unknown>, { setBusy, setFolders, refresh, setError }: FolderScreen) {
  setBusy(true)
  try {
    await change()
    setFolders(await api.localFolders())
    await refresh()
  } catch (e) {
    setError(String(e))
  } finally {
    setBusy(false)
  }
}
