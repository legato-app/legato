import { describe, expect, it, vi } from 'vitest'
import type { Bridge } from './bridge'
import { allowLocalNetwork, askLocalNetwork, checkLocalNetwork, isLocalNetworkRefused, LocalNetworkRefused, whenLocalNetworkRefused, withLocalNetwork } from './localNetwork'

/** Android's side, answering each message later: "yes" at once below Android 17 or once granted, "no" when refused. */
function phone(answer: string | Record<string, string>) {
  const sent: string[] = []
  const network: Bridge = {
    onmessage: null,
    postMessage(text) {
      sent.push(text)
      setTimeout(() => network.onmessage?.({ data: typeof answer === 'string' ? answer : answer[text] }), 1)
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

  it('checks with no dialog: another message, the same answers', async () => {
    const blocked = phone({ check: 'no', ask: 'yes' })
    expect(await checkLocalNetwork(blocked.network)).toBe(false)
    expect(blocked.sent).toEqual(['check'])
  })

  it('a PC has no bridge: nothing to ask or check', async () => {
    expect(await askLocalNetwork(undefined)).toBe(true)
    expect(await checkLocalNetwork(undefined)).toBe(true)
  })

  it('two asks at once both get the answer, from one dialog', async () => {
    const granted = phone('yes')
    expect(await Promise.all([askLocalNetwork(granted.network), askLocalNetwork(granted.network)])).toEqual([true, true])
    expect(granted.sent).toEqual(['ask'])
    // A check and an ask at once: each its own answer.
    const mixed = phone({ check: 'no', ask: 'yes' })
    expect(await Promise.all([checkLocalNetwork(mixed.network), askLocalNetwork(mixed.network)])).toEqual([false, true])
  })

  it('runs the command once allowed (Android 17 granted, or an older Android)', async () => {
    const call = vi.fn(() => Promise.resolve('code'))
    expect(await withLocalNetwork(call, phone('yes').network)).toBe('code')
    expect(call).toHaveBeenCalledOnce()
  })

  it('a refusal never runs the command, says so once and rejects with a refusal that stays quiet', async () => {
    const refused = vi.fn()
    whenLocalNetworkRefused(refused)
    const call = vi.fn(() => Promise.resolve('code'))
    const error = await withLocalNetwork(call, phone('no').network).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LocalNetworkRefused)
    expect(isLocalNetworkRefused(error)).toBe(true)
    expect((error as Error).message).toMatch(/local network/)
    expect(call).not.toHaveBeenCalled()
    expect(refused).toHaveBeenCalledOnce()
    whenLocalNetworkRefused(undefined)
  })

  it('allowing says the refusal too, and only a refusal', async () => {
    const refused = vi.fn()
    whenLocalNetworkRefused(refused)
    expect(await allowLocalNetwork(phone('yes').network)).toBe(true)
    expect(refused).not.toHaveBeenCalled()
    expect(await allowLocalNetwork(phone('no').network)).toBe(false)
    expect(refused).toHaveBeenCalledOnce()
    whenLocalNetworkRefused(undefined)
  })

  it('a failing command is its own error, not a refusal', async () => {
    const refused = vi.fn()
    whenLocalNetworkRefused(refused)
    const error = await withLocalNetwork(() => Promise.reject(new Error('no sender')), phone('yes').network).catch((e: unknown) => e)
    expect(isLocalNetworkRefused(error)).toBe(false)
    expect((error as Error).message).toBe('no sender')
    expect(refused).not.toHaveBeenCalled()
    whenLocalNetworkRefused(undefined)
  })
})
