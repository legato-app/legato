import { afterEach, describe, expect, it, vi } from 'vitest'
import { useStore } from './store'

describe('notifications', () => {
  afterEach(() => {
    vi.useRealTimers()
    useStore.setState({ toasts: [], toastPrefs: { important: false, scale: 1 } })
  })

  it('important only: errors and the ones with a button', () => {
    useStore.setState({ toasts: [], toastPrefs: { important: true, scale: 1 } })
    const { notify } = useStore.getState()
    notify('Liked')
    notify('Removed', { kind: 'removed', action: { label: 'Undo', run: () => {} } })
    notify('Failed', { kind: 'error' })
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(['Removed', 'Failed'])
  })

  it('stays its time times the chosen scale', () => {
    vi.useFakeTimers()
    useStore.setState({ toasts: [], toastPrefs: { important: false, scale: 2 } })
    useStore.getState().notify('Liked')
    vi.advanceTimersByTime(7_900)
    expect(useStore.getState().toasts).toHaveLength(1)
    vi.advanceTimersByTime(200)
    expect(useStore.getState().toasts).toHaveLength(0)
  })

  it('a running job keeps its toast, and its Cancel, whatever is said after it', () => {
    const { notify } = useStore.getState()
    const cancel = { label: 'Cancel', run: () => {} }
    const job = notify('Importing…', { sticky: true, action: cancel })
    for (const said of ['Liked', 'Rated', 'Added', 'Removed']) notify(said)
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(['Importing…', 'Added', 'Removed'])
    notify('Importing… 40 of 200', { sticky: true, id: job })
    expect(useStore.getState().toasts[0]).toMatchObject({ text: 'Importing… 40 of 200', action: cancel })
    // Three jobs at once: the news still shows.
    notify('Sending…', { sticky: true, action: cancel })
    notify('Receiving…', { sticky: true, action: cancel })
    notify('Failed', { kind: 'error' })
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(['Importing… 40 of 200', 'Sending…', 'Receiving…', 'Failed'])
  })

  it('a job without a button leaves like any other message', () => {
    const { notify } = useStore.getState()
    for (const title of ['A', 'B', 'C', 'D', 'E']) notify(`Looking for ${title}`, { sticky: true })
    expect(useStore.getState().toasts.map((t) => t.text)).toEqual(['Looking for C', 'Looking for D', 'Looking for E'])
  })

  it('the end said in the toast of its job: no Cancel left, and it goes by itself', () => {
    vi.useFakeTimers()
    const { notify } = useStore.getState()
    const job = notify('Sending…', { sticky: true, kind: 'info', action: { label: 'Cancel', run: () => {} } })
    vi.advanceTimersByTime(60_000)
    notify('Sent', { id: job })
    expect(useStore.getState().toasts).toMatchObject([{ id: job, text: 'Sent', kind: 'ok', action: undefined }])
    vi.advanceTimersByTime(4_100)
    expect(useStore.getState().toasts).toHaveLength(0)
  })
})
