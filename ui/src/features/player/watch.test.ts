import { describe, expect, it } from 'vitest'
import type { WatchReport } from '../../shared/api'
import { embedReport, embedStarts, missedCommand, physical, useWatch, watchCommand, watchUpdate, watchWish } from './watch'

/** What the shell sends: every field there, null when the page said nothing. */
const report = (r: Partial<WatchReport>): WatchReport => ({ state: null, time: null, duration: null, videoId: null, error: null, reason: null, click: false, ready: false, cropped: false, ...r })

describe('watch page (blocked embeds)', () => {
  it('decides closed, unseen or shown from the player, in one place', () => {
    // No page open: nothing to decide.
    expect(watchWish(null, 'a', false)).toBeNull()
    // The player has no video (song over, local file) or another: the page goes, whatever the layout.
    expect(watchWish('a', null, false)).toBe('close')
    expect(watchWish('a', 'b', true)).toBe('close')
    // Its own video: over the slot, unseen under cover mode, a dialog or a full-screen layer.
    expect(watchWish('a', 'a', false)).toBe('show')
    expect(watchWish('a', 'a', true)).toBe('unseen')
  })

  it('takes the embed commands the store sends', () => {
    expect(watchCommand('playVideo', [])).toEqual({ type: 'play' })
    expect(watchCommand('pauseVideo', [])).toEqual({ type: 'pause' })
    expect(watchCommand('seekTo', [42.5, true])).toEqual({ type: 'seek', seconds: 42.5 })
    expect(watchCommand('setVolume', [140])).toEqual({ type: 'volume', percent: 100 })
    expect(watchCommand('seekTo', ['nope'])).toEqual({ type: 'seek', seconds: 0 })
    // Embed-only commands (captions, loadVideoById) mean nothing there.
    expect(watchCommand('unloadModule', ['captions'])).toBeNull()
  })

  it('reports become the embed updates, late ones from another video are dropped', () => {
    expect(watchUpdate(report({ state: 1, time: 12, duration: 200, videoId: 'abcdefghijk' }), 'abcdefghijk')).toEqual({ state: 1, time: 12, duration: 200 })
    expect(watchUpdate(report({ state: 1, time: 12, videoId: 'otherotherx' }), 'abcdefghijk')).toBeNull()
    // Cookie choice pending on the watch page: said plainly, never a silent pause.
    expect(watchUpdate(report({ error: 'CONSENT' }), 'abcdefghijk')).toEqual({ unplayable: expect.stringContaining('cookie choice') })
    expect(watchUpdate(report({ error: 'UNPLAYABLE', reason: 'Not available in your country' }), 'abcdefghijk')).toEqual({ unplayable: 'Not available in your country', lost: true, code: 'UNPLAYABLE' })
    expect(watchUpdate(report({ error: 'LOGIN_REQUIRED' }), 'abcdefghijk')).toEqual({ unplayable: 'YouTube doesn’t say why', lost: true, code: 'LOGIN_REQUIRED' })
    // The page's word, for the log: only a code of its own kind.
    expect(watchUpdate(report({ error: 'Some words' }), 'abcdefghijk')).toEqual({ unplayable: 'YouTube doesn’t say why', lost: true })
  })

  it('never starts a video in the embed while its watch page plays it', () => {
    expect(embedStarts('abcdefghijk', false)).toBe(true)
    // Paused, restored so or by hand before the embed was there.
    expect(embedStarts('abcdefghijk', true)).toBe(false)
    // Opened as the song is set, before the embed gets it: the embed only cues it, else both sound.
    useWatch.setState({ video: 'abcdefghijk' })
    expect(embedStarts('abcdefghijk', false)).toBe(false)
    expect(embedStarts('otherotherx', false)).toBe(true)
    useWatch.setState({ video: null })
  })

  it('tells an embed just loaded what was pressed as it loaded', () => {
    // Restored paused, then played; started, then paused.
    expect(missedCommand(false, true)).toBe('playVideo')
    expect(missedCommand(true, false)).toBe('pauseVideo')
    expect(missedCommand(true, true)).toBeNull()
    expect(missedCommand(false, false)).toBeNull()
  })

  it('ignores the embed while the watch page plays its video', () => {
    expect(embedReport('abcdefghijk', { error: 150 })).toBe('pass')
    useWatch.setState({ video: 'abcdefghijk' })
    // Its refusal would drop the watch page for another upload; its start would sound twice.
    expect(embedReport('abcdefghijk', { error: 150 })).toBe('drop')
    expect(embedReport('abcdefghijk', { state: 5, time: 0 })).toBe('drop')
    expect(embedReport('abcdefghijk', { state: 1, time: 0.2 })).toBe('pause')
    expect(embedReport('otherotherx', { state: 1 })).toBe('pass')
    useWatch.setState({ video: null })
  })

  it('places the webview in physical pixels', () => {
    expect(physical({ left: 10, top: 20, width: 356, height: 200 }, 1.5)).toEqual({ x: 15, y: 30, width: 534, height: 300 })
  })
})
