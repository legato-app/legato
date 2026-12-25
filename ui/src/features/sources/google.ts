import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { accountKey, api, type SpotifyProgress, type YtmAccount, type YtmAccounts } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { firstImport } from './firstImport'

/** The 15-minute sync, offered at sign-in while it's off (user's choice 2026-10-31): on the import's finished screen, else, that one hidden, in a toast. */
function offerAutoSync() {
  const { settings, update } = useSettings.getState()
  if (settings.autoSync) return
  useStore.getState().notify(tr('Keep YouTube Music up to date?'), { kind: 'info', action: { label: tr('Every 15 minutes'), run: () => update({ autoSync: true }) } })
}

/** One at a time: the import or sync running ends first, its finished screen closed. */
function whenFree(): Promise<void> {
  const free = ({ busy, importRun }: ReturnType<typeof useStore.getState>) => !busy && !importRun
  return new Promise((resolve) => {
    if (free(useStore.getState())) return resolve()
    const off = useStore.subscribe((state) => {
      if (!free(state)) return
      off()
      resolve()
    })
  })
}

/** The account's playlists on the import screen: at the first sign-in, or asked for again after one that brought nothing or was cut short. */
export async function importPlaylists() {
  await whenFree()
  if ((await firstImport(useStore.getState().importSpotifyLists)) && !useStore.getState().importRun) offerAutoSync()
}

/** One more Google account: synced from now on (its channels wait to be picked in Settings), its playlists come in right away. */
async function bringAlso(found: YtmAccounts, added: YtmAccount[]) {
  const synced = found.accounts.filter((account) => found.picked.includes(accountKey(account)) || (added.includes(account) && !account.pageId))
  await api.setYtmAccounts(synced)
  useGoogle.setState({ data: { ...found, picked: synced.map(accountKey) } })
  await whenFree()
  await useStore.getState().sync()
  offerAutoSync()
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

interface Google {
  data?: YtmAccounts
  /** The sign-in window is open. */
  waiting: boolean
  load: () => Promise<YtmAccounts | undefined>
  signIn: (add: boolean) => Promise<void>
}

const showError = (e: unknown) => useStore.setState({ error: String(e) })

// Outside the cards: the welcome may close while Google's window is open, and the playlists still come in.
export const useGoogle = create<Google>()((set, get) => ({
  waiting: false,
  async load() {
    try {
      const data = await api.ytmAccounts()
      set({ data })
      return data
    } catch (e) {
      showError(e)
    }
  },
  async signIn(add) {
    // Open already: brought to the front, the first click waits for it.
    if (get().waiting) return void api.ytmSignIn(add).catch(showError)
    const before = get().data?.accounts.map(accountKey) ?? []
    set({ waiting: true })
    await api.ytmSignIn(add).catch(showError)
    const found = await get().load()
    set({ waiting: false })
    const added = found?.signedIn ? found.accounts.filter((account) => !before.includes(accountKey(account))) : []
    if (!found || !added.length) return
    await (before.length ? bringAlso(found, added).catch(showError) : importPlaylists())
  },
}))

/** Google accounts signed in for YouTube Music, and the sign-in window: once it closes, a new account brings its playlists in. Settings › Accounts and the welcome. */
export function useGoogleAccounts() {
  const google = useGoogle()
  const { load } = google
  useEffect(() => void load(), [load])
  return google
}
