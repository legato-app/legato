import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { whenLocalNetworkRefused } from '../../shared/localNetwork'
import { allowNetworkSync, warnIfSyncBlocked } from './networkBlocked'

const notify = vi.fn(() => 1)
const devicesStatus = vi.fn()
const devicesNetwork = vi.fn<(on: boolean) => Promise<void>>(() => Promise.resolve())
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify }) } }))
vi.mock('../../shared/api', () => ({ api: { devicesStatus: () => devicesStatus(), devicesNetwork: (on: boolean) => devicesNetwork(on) } }))

/** Android 17's side: `check` says what is allowed now, `ask` what its dialog gave. */
function android(check: 'yes' | 'no', ask: 'yes' | 'no') {
  const sent: string[] = []
  const bridge = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(text: string) {
      sent.push(text)
      setTimeout(() => bridge.onmessage?.({ data: text === 'check' ? check : ask }), 1)
    },
  }
  ;(globalThis as unknown as { LegatoNetwork?: unknown }).LegatoNetwork = bridge
  return sent
}

beforeEach(() => {
  notify.mockClear()
  devicesNetwork.mockClear()
})
afterEach(() => {
  delete (globalThis as unknown as { LegatoNetwork?: unknown }).LegatoNetwork
  whenLocalNetworkRefused(undefined)
})

it('says so once when sync is on and Android blocks it, with a button that allows it', async () => {
  devicesStatus.mockResolvedValue({ network: true })
  const sent = android('no', 'yes')
  await warnIfSyncBlocked()
  expect(sent).toEqual(['check'])
  expect(notify).toHaveBeenCalledOnce()
  const [text, options] = notify.mock.calls[0] as unknown as [string, { action: { label: string; run: () => void } }]
  expect(text).toBe('Android blocks sync with your devices')
  expect(options.action.label).toBe('Allow')
})

it('says nothing when sync is off, when Android allows it, or on a PC', async () => {
  devicesStatus.mockResolvedValue({ network: false })
  android('no', 'yes')
  await warnIfSyncBlocked()
  devicesStatus.mockResolvedValue({ network: true })
  android('yes', 'yes')
  await warnIfSyncBlocked()
  delete (globalThis as unknown as { LegatoNetwork?: unknown }).LegatoNetwork
  await warnIfSyncBlocked()
  expect(notify).not.toHaveBeenCalled()
})

it('after a yes the network sync is stopped and started again, so what was heard blocked is heard now', async () => {
  android('no', 'yes')
  expect(await allowNetworkSync()).toBe(true)
  expect(devicesNetwork.mock.calls).toEqual([[false], [true]])
})

it('after a no the sync is left as it was, and the refusal is said', async () => {
  const refused = vi.fn()
  whenLocalNetworkRefused(refused)
  android('no', 'no')
  expect(await allowNetworkSync()).toBe(false)
  expect(devicesNetwork).not.toHaveBeenCalled()
  expect(refused).toHaveBeenCalledOnce()
})
