import { describe, expect, it } from 'vitest'
import { oneAtATime, type Bridge } from './bridge'

/** Android's side with one answer slot, answering a message after `delay` microtask turns. */
function phone(answers: Record<string, string>) {
  const sent: string[] = []
  const bridge: Bridge = {
    onmessage: null,
    postMessage(text) {
      sent.push(text)
      setTimeout(() => bridge.onmessage?.({ data: answers[text] }), 1)
    },
  }
  return { bridge, sent }
}

describe('a bridge with one answer slot', () => {
  it('answers two different questions asked at once, each its own', async () => {
    const { bridge, sent } = phone({ check: 'no', ask: 'yes' })
    const ask = oneAtATime()
    const [check, asked] = await Promise.all([ask(bridge, 'check', String), ask(bridge, 'ask', String)])
    expect([check, asked]).toEqual(['no', 'yes'])
    expect(sent).toEqual(['check', 'ask'])
  })

  it('shares one answer between the same question asked twice', async () => {
    const { bridge, sent } = phone({ ask: 'yes' })
    const ask = oneAtATime()
    const [a, b] = await Promise.all([ask(bridge, 'ask', String), ask(bridge, 'ask', String)])
    expect([a, b, sent]).toEqual(['yes', 'yes', ['ask']])
    // Answered: the next one is a new question.
    expect(await ask(bridge, 'ask', String)).toBe('yes')
    expect(sent).toEqual(['ask', 'ask'])
    expect(bridge.onmessage).toBeNull()
  })
})
