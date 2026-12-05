import { useEffect, useState } from 'react'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { changeFolders } from './watchedFolders'

/** The watched music folders, and `run` for a change to them. */
export function useWatchedFolders() {
  const refresh = useStore((s) => s.refresh)
  const [folders, setFolders] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.localFolders().then(setFolders, () => {})
  }, [])
  const run = (change: () => Promise<unknown>) => changeFolders(change, { setBusy, setFolders, refresh, setError: (error) => useStore.setState({ error }) })
  return { folders, busy, run }
}
