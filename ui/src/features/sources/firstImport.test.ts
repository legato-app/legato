import { beforeEach, expect, it, vi } from 'vitest'

const kept = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
const { api } = await import('../../shared/api')
const { useStore } = await import('../../app/store')
const { due } = await import('./autosyncDue')
const { firstImport, wasCutShort } = await import('./firstImport')

const READ = { playlistId: 4, lists: 3, songs: 42, playable: 42, failed: [] as string[], unsearched: 0 }

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ importRun: undefined, lastSync: undefined, refresh: () => Promise.resolve() })
  vi.spyOn(api, 'onSpotifyImport').mockResolvedValue(() => {})
  vi.spyOn(api, 'onImportDoubt').mockResolvedValue(() => {})
})

const run = () => firstImport(useStore.getState().importSpotifyLists)

it('ends on the import screen, and counts as a sync: the 15-minute one doesn’t read it all again at once', async () => {
  vi.spyOn(api, 'ytmImport').mockResolvedValue(READ)
  expect(await run()).toBe(true)
  expect(useStore.getState().importRun).toMatchObject({ kind: 'youtube', result: READ })
  const { at, report } = useStore.getState().lastSync!
  expect(report).toMatchObject({ playlists: 3, refused: false })
  expect([due({ at, refused: report.refused }, at + 60_000), due({ at, refused: report.refused }, at + 16 * 60_000)]).toEqual([false, true])
})

it('says which lists are missing, and leaves Google alone longer', async () => {
  vi.spyOn(api, 'ytmImport').mockResolvedValue({ ...READ, failed: ['Road trip', 'Its other playlists'] })
  await run()
  expect(useStore.getState().importRun?.result?.failed).toEqual(['Road trip', 'its other playlists'])
  expect(useStore.getState().lastSync?.report.refused).toBe(true)
})

it('stopped by the user: no sync starts it over behind them', async () => {
  vi.spyOn(api, 'ytmImport').mockRejectedValue('canceled')
  expect(await run()).toBe(false)
  expect(useStore.getState().importRun).toBeUndefined()
  expect(useStore.getState().lastSync?.report.refused).toBe(true)
})

it('is known as cut short only when Legato closed in the middle, and told once', async () => {
  vi.spyOn(api, 'ytmImport').mockResolvedValue(READ)
  await run()
  expect(wasCutShort()).toBe(false)
  vi.spyOn(api, 'ytmImport').mockReturnValue(new Promise(() => {}))
  void run()
  await vi.waitFor(() => expect(api.ytmImport).toHaveBeenCalled())
  expect([wasCutShort(), wasCutShort()]).toEqual([true, false])
})
