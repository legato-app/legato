import { beforeEach, expect, it, vi } from 'vitest'
import type { SyncReport, YtmAccount, YtmAccounts } from '../../shared/api'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {} })) }
})
const { api } = await import('../../shared/api')
const { useStore } = await import('../../app/store')
const { useGoogle } = await import('./google')

const account = (authuser: number, pageId: string | null = null): YtmAccount => ({ name: `Listener ${authuser}`, handle: null, photo: null, email: null, authuser, pageId })
const found = (accounts: YtmAccount[], picked = ['0']): YtmAccounts => ({ signedIn: accounts.length > 0, accounts, picked })
const NOTHING: SyncReport = { playlists: 0, errors: [], refused: false, likesGivenUp: 0 }

let closeWindow: () => void
let imports: ReturnType<typeof vi.spyOn>
let syncs: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ importRun: undefined, busy: false, refresh: () => Promise.resolve(), notify: () => 0 })
  useGoogle.setState({ data: undefined, waiting: false })
  vi.spyOn(api, 'onSpotifyImport').mockResolvedValue(() => {})
  vi.spyOn(api, 'onImportDoubt').mockResolvedValue(() => {})
  // The first click waits for the window.
  vi.spyOn(api, 'ytmSignIn').mockImplementationOnce(() => new Promise((resolve) => (closeWindow = resolve))).mockResolvedValue()
  imports = vi.spyOn(api, 'ytmImport').mockResolvedValue({ playlistId: 4, lists: 1, songs: 2, playable: 2, failed: [], unsearched: 0 })
  syncs = vi.spyOn(api, 'sync').mockResolvedValue(NOTHING)
})

/** Signs in; `now`: the accounts once Google's window is gone. */
async function signIn(now: YtmAccounts, add = false) {
  const accounts = vi.spyOn(api, 'ytmAccounts').mockResolvedValue(now)
  const done = useGoogle.getState().signIn(add)
  // A second click brings the window forward, nothing more.
  void useGoogle.getState().signIn(add)
  expect([useGoogle.getState().waiting, accounts.mock.calls.length]).toEqual([true, 0])
  closeWindow()
  await done
  expect([useGoogle.getState().waiting, accounts.mock.calls.length]).toEqual([false, 1])
}

it('brings the first account in once, on the import screen', async () => {
  await signIn(found([account(0), account(0, '12')]))
  expect([imports.mock.calls.length, syncs.mock.calls.length]).toEqual([1, 0])
  expect(useStore.getState().importRun).toMatchObject({ kind: 'youtube', result: { songs: 2 } })
})

it('Google’s window closed without a sign-in: nothing is asked', async () => {
  await signIn(found([]))
  expect([imports.mock.calls.length, syncs.mock.calls.length]).toEqual([0, 0])
})

it('one more account is synced from then on, its channels left to pick', async () => {
  useGoogle.setState({ data: found([account(0), account(0, '12')]) })
  const picked = vi.spyOn(api, 'setYtmAccounts').mockResolvedValue()
  await signIn(found([account(0), account(0, '12'), account(1), account(1, '34')]), true)
  expect(picked.mock.calls).toEqual([[[account(0), account(1)]]])
  expect(useGoogle.getState().data?.picked).toEqual(['0', '1'])
  expect([imports.mock.calls.length, syncs.mock.calls.length]).toEqual([0, 1])
})

it('waits for the import running: nothing is read twice at once', async () => {
  vi.spyOn(api, 'ytmAccounts').mockResolvedValue(found([account(0)]))
  useStore.setState({ busy: true })
  const done = useGoogle.getState().signIn(false)
  closeWindow()
  await new Promise((resolve) => setTimeout(resolve))
  expect(imports).not.toHaveBeenCalled()
  useStore.setState({ busy: false })
  await done
  expect(imports).toHaveBeenCalledTimes(1)
})
