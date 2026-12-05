import { beforeEach, expect, it, vi } from 'vitest'
import { startSpotifyKeyNotice } from './spotifyKeyNotice'

const calls = vi.hoisted(() => ({ retire: vi.fn(), direction: vi.fn(() => Promise.resolve()), saved: vi.fn(), notify: vi.fn(), go: vi.fn(), report: vi.fn(), phone: false }))
vi.mock('../../shared/api', () => ({ api: { spotifyKeyRetire: calls.retire, setSyncDirection: calls.direction, syncDirections: calls.saved } }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify: calls.notify, go: calls.go }) } }))
vi.mock('../../shared/diag', () => ({ reportError: calls.report }))
vi.mock('../../shared/liteCuts', () => ({ offered: () => true }))
vi.mock('../../shared/platform', () => ({
  get phoneApp() {
    return calls.phone
  },
}))

const start = async () => {
  startSpotifyKeyNotice()
  await new Promise((done) => setTimeout(done))
}

beforeEach(() => {
  vi.clearAllMocks()
  calls.phone = false
})

it('says once that the key is gone, with the way to Add music', async () => {
  calls.retire.mockResolvedValue(true)
  await start()
  expect(calls.notify).toHaveBeenCalledTimes(1)
  calls.notify.mock.calls[0][1].action.run()
  expect(calls.go).toHaveBeenCalledWith({ name: 'add' })
  expect(calls.direction).not.toHaveBeenCalled()
})

it('says nothing without a key, or when the keychain refused', async () => {
  calls.retire.mockResolvedValue(false)
  await start()
  calls.retire.mockRejectedValue(new Error('refused'))
  await start()
  expect(calls.notify).not.toHaveBeenCalled()
  expect(calls.report).toHaveBeenCalledTimes(1)
})

it('turns the direction back on where no row could', async () => {
  calls.phone = true
  calls.retire.mockResolvedValue(true)
  calls.saved.mockResolvedValue({ spotify: 'off' })
  await start()
  expect(calls.direction).toHaveBeenCalledWith('spotify', 'both')
})

it('writes no direction that already lets imports in', async () => {
  calls.phone = true
  calls.retire.mockResolvedValue(true)
  for (const saved of [{}, { spotify: 'pull' }]) {
    calls.saved.mockResolvedValue(saved)
    await start()
  }
  expect(calls.saved).toHaveBeenCalledTimes(2)
  expect(calls.direction).not.toHaveBeenCalled()
})
