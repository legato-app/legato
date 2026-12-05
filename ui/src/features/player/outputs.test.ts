import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: (string | null)[] = []
const devices = { names: ['Speakers', 'Headphones'], changed: [] as (() => void)[], refuse: false }
vi.mock('../../shared/api', () => ({
  api: {
    outputDevices: () => Promise.resolve({ names: devices.names, current: 'Speakers' }),
    onOutputsChanged: (cb: () => void) => {
      devices.changed.push(cb)
      const refused = devices.refuse
      devices.refuse = false
      return refused ? Promise.reject(new Error('refused')) : Promise.resolve(() => {})
    },
    setOutputDevice: (n: string | null) => (calls.push(n), n === 'Gone' ? Promise.reject(new Error('gone')) : Promise.resolve()),
  },
}))
const { chooseOutput, refreshOutputs, useOutputs } = await import('./outputs')
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('output device', () => {
  beforeEach(() => (calls.length = 0, useOutputs.setState({ names: [], current: null })))
  it('lists the devices and the one picked', async () => {
    refreshOutputs()
    await tick()
    expect(useOutputs.getState()).toMatchObject({ names: ['Speakers', 'Headphones'], current: 'Speakers' })
  })
  it('asks again when a device is plugged in or out, listening once', async () => {
    refreshOutputs()
    refreshOutputs()
    devices.names = ['Speakers']
    expect(devices.changed).toHaveLength(1)
    devices.changed[0]()
    await tick()
    expect(useOutputs.getState().names).toEqual(['Speakers'])
  })
  it('listens again at the next ask after a listen that failed', async () => {
    vi.resetModules()
    const fresh = await import('./outputs')
    devices.changed.length = 0
    devices.refuse = true
    fresh.refreshOutputs()
    await tick()
    fresh.refreshOutputs()
    expect(devices.changed).toHaveLength(2)
  })
  it('keeps a pick that worked, and asks again after one that failed', async () => {
    chooseOutput('Headphones')
    await tick()
    expect(useOutputs.getState().current).toBe('Headphones')
    chooseOutput('Gone')
    await tick()
    expect(calls).toEqual(['Headphones', 'Gone'])
    expect(useOutputs.getState().current).toBe('Speakers')
  })
})
