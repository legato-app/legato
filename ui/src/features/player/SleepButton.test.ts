import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SleepButton } from './SleepButton'
import { useSleep } from './sleep'

// A static render reads a store's first state: here, the one set now.
vi.mock('./sleep', async (original) => {
  const real = await original<typeof import('./sleep')>()
  return { ...real, useSleep: Object.assign((select: (s: ReturnType<typeof real.useSleep.getState>) => unknown) => select(real.useSleep.getState()), real.useSleep) }
})

const sign = (ends: ReturnType<typeof useSleep.getState>['ends'], props: Parameters<typeof SleepButton>[0] = {}) => {
  useSleep.setState({ ends })
  return renderToStaticMarkup(createElement(SleepButton, props))
}

describe('the sleep timer’s sign', () => {
  it('is nothing without a timer, a bare moon where the button is always there', () => {
    expect(sign(null)).toBe('')
    expect(sign(null, { always: true })).toContain('aria-label="Sleep timer"')
  })

  it('says the time left, or what it waits for', () => {
    expect(sign(Date.now() + 22.5 * 60_000)).toContain('>23 min</span>')
    expect(sign('song')).toContain('>End of song</span>')
    expect(sign('chapter', { stacked: true })).toContain('aria-label="Sleep timer: End of chapter"')
  })
})
