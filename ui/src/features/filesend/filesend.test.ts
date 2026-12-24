import { beforeEach, expect, it, vi } from 'vitest'
import type { SyncDeviceRow } from '../../shared/generated'

const { api, notify, notifyError, dismissToast } = vi.hoisted(() => ({ api: { filesSend: vi.fn() }, notify: vi.fn(() => 7), notifyError: vi.fn(), dismissToast: vi.fn() }))
vi.mock('../../shared/api', () => ({ api }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify, dismissToast }) } }))
vi.mock('../../app/notifyError', () => ({ notifyError }))
vi.mock('../../shared/ui/Ask', () => ({ ask: vi.fn() }))

const { sendTo } = await import('./filesend')
const device = (id: string): SyncDeviceRow => ({ id, name: 'Desk', os: 'windows', form: 'desktop', trusted: true, here: false, offering: false, synced: null, refused: false })

beforeEach(() => vi.clearAllMocks())

it('says it is connecting, asks a device once at a time, and says why it failed', async () => {
  let fail!: (reason: string) => void
  api.filesSend.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  const first = sendTo(device('a'), [1])
  expect(notify).toHaveBeenCalledWith('Connecting to Desk…', expect.objectContaining({ sticky: true }))
  await sendTo(device('a'), [1])
  expect(api.filesSend).toHaveBeenCalledTimes(1)
  fail('Unreachable')
  await first
  expect(dismissToast).toHaveBeenCalledWith(7)
  expect(notifyError).toHaveBeenCalledWith('Unreachable')
  // Over: it can be tried again.
  api.filesSend.mockResolvedValueOnce(undefined)
  await sendTo(device('a'), [1])
  expect(api.filesSend).toHaveBeenCalledTimes(2)
})
