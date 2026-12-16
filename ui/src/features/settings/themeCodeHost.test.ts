import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginCall } from '../../shared/api'
import { DEFAULTS, type Theme } from '../../shared/theme/theme'

const { api, notify, go, runThemeAction, settings } = vi.hoisted(() => ({
  api: { themeCodeStart: vi.fn(), themeCodeStop: vi.fn(), themeCodeRunning: vi.fn(), themeCodeForget: vi.fn() },
  notify: vi.fn(),
  go: vi.fn(),
  runThemeAction: vi.fn(),
  settings: { current: {} as Record<string, unknown> },
}))
vi.mock('../../shared/api', () => ({ api }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: settings.current }) } }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify, go }) } }))
vi.mock('../../app/arrangeDraft', () => ({ useArrangeDraft: { getState: () => ({ draft: null }) } }))
vi.mock('../plugins/host', () => ({ replyTo: vi.fn() }))
vi.mock('./themeCodeActions', () => ({ runThemeAction }))
vi.mock('./themeCode', () => ({ themeCodeHere: true }))
vi.mock('./themeCodeEvents', () => ({ nowState: () => ({ track: null, playing: false, durationMs: null }), nowQueue: () => ({ index: -1, tracks: [] }), startThemeEvents: () => () => {} }))

const { useThemeCode, runningOutput } = await import('../../app/themeCodeOutput')
const { answerThemeCode, followThemeCode, forgetThemeCode, heardOfStop } = await import('./themeCodeHost')

const night = { id: 'custom-night', name: 'Night', script: { api: 1, code: 'theme.style("a{}")' } } as Theme
const call = (method: string, args: Record<string, unknown>, plugin = 'theme.custom-night'): PluginCall => ({ plugin, id: 1, method, args })
const output = () => runningOutput(useThemeCode.getState())

function choose(theme: Theme | undefined, themeCode = true) {
  settings.current = { ...DEFAULTS, themeCode, theme: theme?.id ?? 'modern', customThemes: theme ? [theme] : [] }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.themeCodeStop.mockResolvedValue(undefined)
  api.themeCodeForget.mockResolvedValue(undefined)
  api.themeCodeStart.mockResolvedValue('theme.custom-night')
  api.themeCodeRunning.mockResolvedValue('theme.custom-night')
  useThemeCode.setState({ running: null, outputs: {} })
})

describe('the theme’s code, run', () => {
  it('starts the current theme’s code, and keeps what it changed before the start’s answer came', async () => {
    choose(night)
    api.themeCodeStart.mockImplementation(async () => {
      await answerThemeCode(call('theme.style', { css: '.glow { color: red }' }))
      return 'theme.custom-night'
    })
    await followThemeCode()
    expect(api.themeCodeStart).toHaveBeenCalledWith('custom-night', 'Night', night.script)
    expect(output()?.css).toBe('.glow { color: red }')
    // The same theme and code: not started again.
    await followThemeCode()
    expect(api.themeCodeStart).toHaveBeenCalledTimes(1)
  })

  it('answers its own calls and what plays, and refuses what it may not do', async () => {
    choose(night)
    await followThemeCode(true)
    await answerThemeCode(call('theme.vars', { vars: { '--glow': '1' } }))
    await answerThemeCode(call('theme.classes', { surface: 'playerBar', names: ['loud'] }))
    await answerThemeCode(call('theme.layout', { layout: { v: 1, regions: { right: ['sidebar'] } } }))
    await answerThemeCode(call('theme.slot', { id: 'now', parts: [{ type: 'lyrics' }] }))
    expect(output()).toEqual({ css: '', vars: { '--glow': '1' }, classes: { playerBar: ['loud'] }, layout: { v: 1, regions: { right: ['sidebar'] } }, slots: { now: [{ type: 'lyrics' }] } })
    await expect(answerThemeCode(call('theme.classes', { surface: 'brand', names: ['gone'] }))).rejects.toThrow()
    await expect(answerThemeCode(call('player.state', {}))).resolves.toEqual({ track: null, playing: false, durationMs: null })
    await expect(answerThemeCode(call('theme.unknown', {}))).rejects.toThrow(/version/)
  })

  it('moves the app to the pages it may open, once a second at most', async () => {
    choose(night)
    await followThemeCode(true)
    await answerThemeCode(call('theme.navigate', { page: 'albums' }))
    expect(go).toHaveBeenCalledWith({ name: 'albums' })
    await expect(answerThemeCode(call('theme.action', { id: 'next' }))).rejects.toThrow(/once a second/i)
    await expect(answerThemeCode(call('theme.navigate', { page: 'settings' }))).rejects.toThrow(/can’t open/)
    expect(runThemeAction).not.toHaveBeenCalled()
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000)
    await answerThemeCode(call('theme.action', { id: 'next' }))
    expect(runThemeAction).toHaveBeenCalledWith('next')
    vi.restoreAllMocks()
  })

  it('takes off all it changed when it stops by itself, and says so', async () => {
    choose(night)
    await followThemeCode(true)
    await answerThemeCode(call('theme.style', { css: 'a{}' }))
    api.themeCodeRunning.mockResolvedValue(null)
    // Rust's word that its state changed: what the host listens to.
    await heardOfStop()
    expect(output()).toBeUndefined()
    expect(useThemeCode.getState()).toEqual({ running: null, outputs: {} })
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('stopped'), { kind: 'error' })
  })

  it('stops it, quietly, when the theme changes, the setting goes off or the permission is taken back', async () => {
    choose(night)
    await followThemeCode(true)
    await answerThemeCode(call('theme.style', { css: 'a{}' }))
    choose(night, false)
    await followThemeCode()
    expect(api.themeCodeStop).toHaveBeenCalled()
    expect(useThemeCode.getState().outputs).toEqual({})
    choose(night)
    await followThemeCode()
    await forgetThemeCode(night)
    expect(api.themeCodeForget).toHaveBeenCalledWith('custom-night')
    expect(useThemeCode.getState().running).toBeNull()
    expect(notify).not.toHaveBeenCalled()
  })

  it('runs nothing that Rust didn’t start (not allowed here, a safe start)', async () => {
    choose(night)
    api.themeCodeStart.mockResolvedValue(null)
    await followThemeCode(true)
    await answerThemeCode(call('theme.style', { css: 'a{}' }))
    expect(output()).toBeUndefined()
  })
})
