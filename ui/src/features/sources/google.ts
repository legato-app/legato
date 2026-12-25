import { useCallback, useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type SpotifyProgress, type YtmAccount } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { firstImport } from './firstImport'

/** The 15-minute sync, offered at sign-in while it's off (user's choice 2026-10-31): on the import's finished screen, else, that one hidden, in a toast. */
function offerAutoSync() {
  const { settings, update } = useSettings.getState()
  if (settings.autoSync) return
  useStore.getState().notify(tr('Keep YouTube Music up to date?'), { kind: 'info', action: { label: tr('Every 15 minutes'), run: () => update({ autoSync: true }) } })
}

/** A new account's playlists come in right away: the first one's on the import screen, unless something runs already. */
async function bringIn(first: boolean) {
  const { sync, importSpotifyLists, busy, importRun } = useStore.getState()
  if (!first || busy || importRun) await sync()
  else if (!(await firstImport(importSpotifyLists))) return
  if (!useStore.getState().importRun) offerAutoSync()
}

/** The list a sync of the accounts just brought in, while it runs. */
export function useListRead() {
  const syncing = useStore((s) => s.busy && (!s.importRun || s.importRun.kind === 'youtube'))
  const [read, setRead] = useState<SpotifyProgress>()
  useEffect(() => {
    if (!syncing) return
    const off = api.onSpotifyImport(setRead)
    return () => {
      void off.then((f) => f())
      setRead(undefined)
    }
  }, [syncing])
  return read
}

/**
 * Google accounts signed in for YouTube Music, and the sign-in window: while it's open, checked every 2 s (it closes
 * itself once signed in); a new account brings its playlists in right away. Settings › Accounts and the welcome.
 */
export function useGoogleAccounts() {
  const [data, setData] = useState<{ signedIn: boolean; accounts: YtmAccount[]; picked: string[] }>()
  const [waiting, setWaiting] = useState(false)
  const load = useCallback(
    () =>
      api
        .ytmAccounts()
        .then((d) => {
          setData(d)
          return d
        })
        .catch((e) => {
          useStore.setState({ error: String(e) })
          return undefined
        }),
    [],
  )
  useEffect(() => void load(), [load])
  // Sign-in window open: watch for the session (window closes itself once signed in).
  useEffect(() => {
    if (!waiting) return
    const before = data?.accounts.length ?? 0
    const id = setInterval(async () => {
      const d = await load()
      if (d?.signedIn && d.accounts.length > before) {
        setWaiting(false)
        void bringIn(before === 0)
      }
    }, 2000)
    return () => clearInterval(id)
  }, [waiting, load, data?.accounts.length])

  const signIn = (add: boolean) => {
    setWaiting(true)
    api.ytmSignIn(add).catch((e) => useStore.setState({ error: String(e) }))
  }
  return { data, waiting, load, signIn }
}
