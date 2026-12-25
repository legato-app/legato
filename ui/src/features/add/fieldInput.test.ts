import { describe, expect, it, vi } from 'vitest'

vi.mock('../../app/store', () => ({ useStore: {} }))
vi.mock('../../shared/api', () => ({ api: {} }))
const { droppedText, sendsAtEnter, withDropped } = await import('./fieldInput')

describe('Enter in Add music’s field', () => {
  const enter = (over: { key?: string; shiftKey?: boolean; isComposing?: boolean } = {}) => ({ key: over.key ?? 'Enter', shiftKey: !!over.shiftKey, nativeEvent: { isComposing: !!over.isComposing } })

  it('sends one line', () => {
    expect(sendsAtEnter(enter(), 'AC/DC\n', false)).toBe(true)
    expect(sendsAtEnter(enter({ key: 'a' }), 'AC/DC', false)).toBe(false)
  })

  it('goes on in a list, with Shift, inside a word being composed and on a phone', () => {
    expect(sendsAtEnter(enter(), 'a - b\nc - d', false)).toBe(false)
    expect(sendsAtEnter(enter({ shiftKey: true }), 'a - b', false)).toBe(false)
    expect(sendsAtEnter(enter({ isComposing: true }), 'おと', false)).toBe(false)
    expect(sendsAtEnter(enter(), 'a - b', true)).toBe(false)
  })
})

describe('a drop on Add music’s field', () => {
  const drop = (data: Record<string, string>, files = 0) => ({ files: { length: files }, getData: (type: string) => data[type] ?? '' }) as unknown as DataTransfer

  it('takes text, or a link that comes without any', () => {
    expect(droppedText(drop({ 'text/plain': ' a - b\n' }))).toBe('a - b')
    expect(droppedText(drop({ 'text/uri-list': 'https://youtu.be/5NV6Rdv1a3I' }))).toBe('https://youtu.be/5NV6Rdv1a3I')
    expect(droppedText(drop({}))).toBeNull()
  })

  it('leaves files and Discord’s links to the window', () => {
    expect(droppedText(drop({ 'text/plain': 'C:\\list.txt' }, 1))).toBeNull()
    expect(droppedText(drop({ 'text/uri-list': 'https://cdn.discordapp.com/attachments/1/2/a.lmix' }))).toBeNull()
  })

  it('joins what is there on its own line', () => {
    expect(withDropped('', 'a - b')).toBe('a - b')
    expect(withDropped('a - b\n', 'c - d')).toBe('a - b\nc - d')
  })
})
