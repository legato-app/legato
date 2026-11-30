import { afterEach, describe, expect, it, vi } from 'vitest'
import { takeLink } from './discordDrop'
import { onWindowDragOver, onWindowDrop } from './windowDrop'

vi.mock('./discordDrop', async (original) => ({ ...(await original<typeof import('./discordDrop')>()), takeLink: vi.fn() }))

// No DOM in tests: the parts of a drag event the handlers read.
const drag = (data: Record<string, string>, files: string[] = [], inField = false) => {
  const types = [...Object.keys(data), ...(files.length ? ['Files'] : [])]
  const event = { preventDefault: vi.fn(), target: { closest: () => (inField ? {} : null) }, dataTransfer: { types, files, getData: (type: string) => data[type] ?? '' } }
  return event as unknown as DragEvent
}

describe('a drag over the window', () => {
  const posted = vi.fn()
  const withWebView2 = () => vi.stubGlobal('window', { chrome: { webview: { postMessageWithAdditionalObjects: posted } } })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('is accepted for files and links, not for plain text', () => {
    for (const [event, accepted] of [[drag({}, ['a.mp3']), 1], [drag({ 'text/uri-list': 'https://example.com' }), 1], [drag({ 'text/plain': 'word' }), 0]] as const) {
      onWindowDragOver(event)
      expect(event.preventDefault).toHaveBeenCalledTimes(accepted)
    }
  })

  it('fetches a Discord link, even with a file beside it', () => {
    withWebView2()
    const event = drag({ 'text/uri-list': 'https://cdn.discordapp.com/attachments/1/2/card.png' }, ['card.png'])
    onWindowDrop(event)
    expect(takeLink).toHaveBeenCalledWith('https://cdn.discordapp.com/attachments/1/2/card.png')
    expect(posted).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('hands dropped files to WebView2, and never lets it open them', () => {
    withWebView2()
    const event = drag({}, ['a.mp3', 'b.flac'])
    onWindowDrop(event)
    expect(posted).toHaveBeenCalledWith({ legatoDrop: true }, ['a.mp3', 'b.flac'])
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it('follows no other link, and leaves one dropped in a text field to the field', () => {
    const outside = drag({ 'text/uri-list': 'https://example.com' })
    const inside = drag({ 'text/uri-list': 'https://example.com' }, [], true)
    onWindowDrop(outside)
    onWindowDrop(inside)
    expect(outside.preventDefault).toHaveBeenCalled()
    expect(inside.preventDefault).not.toHaveBeenCalled()
    expect(takeLink).not.toHaveBeenCalled()
  })
})
