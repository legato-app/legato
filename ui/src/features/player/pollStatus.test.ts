import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayerStatus } from '../../shared/api'
import { pollStatus } from './pollStatus'

const at = (positionMs: number) => ({ positionMs }) as PlayerStatus

describe('the engine asked for its status', () => {
  let answers: { resolve: (status: PlayerStatus) => void; reject: () => void }[]
  const heard = vi.fn()
  const ask = () => new Promise<PlayerStatus>((resolve, reject) => answers.push({ resolve, reject }))
  beforeEach(() => {
    vi.useFakeTimers()
    answers = []
    heard.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('waits for a slow answer before asking again, and goes on after a failed one', async () => {
    const stop = pollStatus(ask, heard)
    await vi.advanceTimersByTimeAsync(1000)
    expect(answers).toHaveLength(1)
    answers[0].reject()
    await vi.advanceTimersByTimeAsync(250)
    answers[1].resolve(at(500))
    await vi.advanceTimersByTimeAsync(0)
    expect(heard.mock.calls).toEqual([[at(500)]])
    stop()
  })

  it('stopped: the answer still on its way is not heard', async () => {
    const stop = pollStatus(ask, heard)
    await vi.advanceTimersByTimeAsync(250)
    stop()
    answers[0].resolve(at(500))
    await vi.advanceTimersByTimeAsync(1000)
    expect(heard).not.toHaveBeenCalled()
    expect(answers).toHaveLength(1)
  })
})
