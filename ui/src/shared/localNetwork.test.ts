import { describe, expect, it, vi } from 'vitest'
import { askLocalNetwork, whenLocalNetworkRefused, withLocalNetwork } from './localNetwork'

/** Android's side, answering each message: "yes" at once below Android 17 or once granted, "no" when refused. */
function phone(answer: string) {
  const sent: string[] = []
  const network = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(text: string) {
      sent.push(text)
      queueMicrotask(() => network.onmessage?.({ data: answer }))
    },
  }
  return { network, sent }
}

describe('local network permission', () => {
  it('asks Android and takes its answer', async () => {
    const granted = phone('yes')
    expect(await askLocalNetwork(granted.network)).toBe(true)
    expect(granted.sent).toEqual(['ask'])
    expect(granted.network.onmessage).toBeNull()
    expect(await askLocalNetwork(phone('no').network)).toBe(false)
  })

  it('a PC has no bridge: nothing to ask', async () => {
    expect(await askLocalNetwork(undefined)).toBe(true)
  })

  it('runs the command once allowed (Android 17 granted, or an older Android)', async () => {
    const call = vi.fn(() => Promise.resolve('code'))
    expect(await withLocalNetwork(call, phone('yes').network)).toBe('code')
    expect(call).toHaveBeenCalledOnce()
  })

  it('a refusal never runs the command, says so once and rejects in plain words', async () => {
    const refused = vi.fn()
    whenLocalNetworkRefused(refused)
    const call = vi.fn(() => Promise.resolve('code'))
    await expect(withLocalNetwork(call, phone('no').network)).rejects.toThrow(/local network/)
    expect(call).not.toHaveBeenCalled()
    expect(refused).toHaveBeenCalledOnce()
    whenLocalNetworkRefused(undefined)
  })

  it('a failing command is its own error, not a refusal', async () => {
    const refused = vi.fn()
    whenLocalNetworkRefused(refused)
    await expect(withLocalNetwork(() => Promise.reject(new Error('no sender')), phone('yes').network)).rejects.toThrow('no sender')
    expect(refused).not.toHaveBeenCalled()
    whenLocalNetworkRefused(undefined)
  })
})
