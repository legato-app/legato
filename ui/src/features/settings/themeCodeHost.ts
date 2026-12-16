import { useArrangeDraft } from '../../app/arrangeDraft'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { isThemeCode, runningOutput, useThemeCode } from '../../app/themeCodeOutput'
import { api, type PluginCall } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { codeCss, codeLayout, NO_OUTPUT, varsCss, withClasses, withSlot, withVars, type CodeOutput } from '../../shared/theme/codeOutput'
import type { Theme } from '../../shared/theme/theme'
import { replyTo } from '../plugins/host'
import { brandCovered } from './brandCover'
import { runThemeAction } from './themeCodeActions'
import { themeCodeHere } from './themeCode'
import { nowQueue, nowState, startThemeEvents } from './themeCodeEvents'
import { movePacer, themePageView } from './themePages'

/**
 * The current theme's code, run (plan-v2 "Theme code", slice 4): started in Rust once this PC allowed it, its calls
 * answered here (its CSS, CSS variables, class names on the shell's parts, layout), all of it taken off when the code
 * stops, throws at its start, or the theme changes. Rust checked every call against what a theme may do. What it hears
 * of the app: `themeCodeEvents.ts` (slice 5).
 */

/** The current theme, when its code may run here: a theme of one's own with code, the setting on. */
function wantedTheme(): Theme | undefined {
  const { settings } = useSettings.getState()
  if (!themeCodeHere || !settings.themeCode) return undefined
  return settings.customThemes.find((own) => own.id === settings.theme && own.script)
}

/** The theme and code last started, so a settings change that touches neither starts nothing. */
let startedFor: string | null = null
/** Each start or stop a turn: an answer that comes after a newer turn is passed over. */
let turn = 0

/** What the theme's code asked for (all of it approved, or it wouldn't run). */
const askedPermissions = (theme: Theme | undefined): string[] => {
  const asked = (theme?.script as { permissions?: unknown } | undefined)?.permissions
  return Array.isArray(asked) ? asked.filter((name): name is string => typeof name === 'string') : []
}

/** The run that covered Legato's logo: none of its changes show again until it stops (plan-v2 slice 7). */
let coveredRun: string | null = null

/** Its moves (pages, actions): once a second at most, counted from its start. */
const moves = movePacer()

const clear = () => {
  coveredRun = null
  moves.reset()
  useThemeCode.setState({ running: null, outputs: {} })
}

/** Starts the current theme's code, or stops any; `again`: even when the same code was started before (just allowed). */
export async function followThemeCode(again = false) {
  const theme = wantedTheme()
  const key = theme ? `${theme.id}\n${JSON.stringify(theme.script)}` : null
  if (!again && key === startedFor) return
  startedFor = key
  const mine = ++turn
  // Off first: nothing of the last run shows under the new one.
  clear()
  if (!theme?.script) return void api.themeCodeStop().catch(() => {})
  const running = await api.themeCodeStart(theme.id, theme.name, theme.script).catch(() => null)
  if (mine !== turn) return
  useThemeCode.setState((state) => ({ running, outputs: running && state.outputs[running] ? { [running]: state.outputs[running] } : {} }))
  // It may have thrown before the answer came: its stop was heard while nothing ran yet.
  if (running) void heardOfStop()
}

/** The user takes back their permission: off now, quietly (Rust stops it), never said as a stop. */
export async function forgetThemeCode(theme: Theme) {
  turn++
  clear()
  await api.themeCodeForget(theme.id)
}

/** Rust says a theme's code changed state: one that stopped by itself (an error, too slow) leaves nothing behind. */
export async function heardOfStop() {
  const was = useThemeCode.getState().running
  if (!was) return
  const mine = turn
  const running = await api.themeCodeRunning().catch(() => null)
  if (running === was || mine !== turn || useThemeCode.getState().running !== was) return
  clear()
  useStore.getState().notify(tr('This theme’s code stopped: what it changed is taken off'), { kind: 'error' })
}

/** A call of a theme's code: what it changed kept, what plays told, the app moved where it may (slice 8). */
export async function answerThemeCode(call: PluginCall): Promise<unknown> {
  const args = call.args
  const change = (patch: (output: CodeOutput) => Partial<CodeOutput>) => {
    if (call.plugin === coveredRun) throw new Error('It covered Legato’s logo: its changes stay off until it starts again')
    useThemeCode.setState((state) => {
      const output = state.outputs[call.plugin] ?? NO_OUTPUT
      return { outputs: { ...state.outputs, [call.plugin]: { ...output, ...patch(output) } } }
    })
  }
  // Not while the user arranges the app, nor faster than once a second.
  const move = () => {
    if (useArrangeDraft.getState().draft !== null) throw new Error('The app is being arranged')
    if (!moves.allow(performance.now())) throw new Error('Once a second at most')
  }
  switch (call.method) {
    case 'theme.style':
      change(() => ({ css: codeCss(args.css) }))
      return null
    case 'theme.vars':
      change((output) => ({ vars: withVars(output.vars, args.vars) }))
      return null
    case 'theme.classes':
      change((output) => ({ classes: withClasses(output.classes, args.surface, args.names) }))
      return null
    case 'theme.layout':
      change(() => ({ layout: codeLayout(args.layout) }))
      return null
    case 'theme.slot':
      change((output) => ({ slots: withSlot(output.slots, args.id, args.parts) }))
      return null
    case 'player.state':
      return nowState()
    case 'player.queue':
      return nowQueue()
    case 'theme.navigate': {
      const view = themePageView(args.page)
      if (!view) throw new Error(`A theme can’t open this page: ${String(args.page)}`)
      move()
      useStore.getState().go(view)
      return null
    }
    case 'theme.action':
      move()
      runThemeAction(args.id)
      return null
  }
  throw new Error(`${call.method} isn’t in this version of Legato yet`)
}

const styleElement = (id: string) => {
  let element = document.getElementById(id) as HTMLStyleElement | null
  if (!element) {
    element = document.createElement('style')
    element.id = id
  }
  // Before the guard that keeps Legato's name and logo (`settings.ts` themeCss), after the theme's own CSS.
  const guard = document.getElementById('brand-guard')
  if (guard) {
    if (element.nextElementSibling !== guard) guard.before(element)
  } else if (!element.isConnected) document.head.appendChild(element)
  return element
}

const setText = (element: HTMLStyleElement, text: string) => {
  if (element.textContent !== text) element.textContent = text
}

/** The running code's CSS and variables on the page; its CSS paused while the app is arranged. */
function showStyles() {
  const output = runningOutput(useThemeCode.getState())
  const arranging = useArrangeDraft.getState().draft !== null
  setText(styleElement('theme-code-css'), output && !arranging ? output.css : '')
  setText(styleElement('theme-code-vars'), output ? varsCss(output.vars) : '')
}

/** After a change the code made, once drawn: Legato's name and logo covered takes all of its changes off for the run. */
function checkBrand() {
  const { running } = useThemeCode.getState()
  if (!running || running === coveredRun || useArrangeDraft.getState().draft !== null) return
  const brands = [...document.querySelectorAll<HTMLElement>('[data-brand]:not([data-toasts])')]
  if (!brandCovered<Element>(brands, (x, y) => document.elementFromPoint(x, y), window.innerWidth, window.innerHeight)) return
  coveredRun = running
  useThemeCode.setState((state) => ({ outputs: { ...state.outputs, [running]: NO_OUTPUT } }))
  useStore.getState().notify(tr('This theme’s code covered Legato’s logo: its changes are taken off'), { kind: 'error' })
}

/** Two frames on: React drew the new layout and parts, the browser laid out the new CSS. */
const afterDrawn = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run))

/** Mounted once (deferred): the current theme's code followed, its calls answered, its styles kept on the page. Returns cleanup. */
export async function startThemeCode(): Promise<() => void> {
  if (!themeCodeHere) return () => {}
  // Listening before the code starts: its first calls find an answer.
  const offCalls = await api.onPluginCall((call) => void (isThemeCode(call.plugin) && replyTo(call, answerThemeCode)))
  void followThemeCode()
  const offSettings = useSettings.subscribe((state, before) => {
    if (state.settings !== before.settings) void followThemeCode()
  })
  const offOutput = useThemeCode.subscribe((state, before) => {
    showStyles()
    if (runningOutput(state) !== runningOutput(before)) afterDrawn(checkBrand)
  })
  // What it hears, from its start to its stop.
  let stopEvents: (() => void) | undefined
  const offEvents = useThemeCode.subscribe((state, before) => {
    if (state.running === before.running) return
    stopEvents?.()
    stopEvents = state.running ? startThemeEvents(state.running, askedPermissions(wantedTheme())) : undefined
  })
  const offDraft = useArrangeDraft.subscribe((state, before) => (state.draft === null) !== (before.draft === null) && showStyles())
  const states = api.onPluginState((id) => void (isThemeCode(id) && heardOfStop()))
  return () => {
    offEvents()
    stopEvents?.()
    offCalls()
    offSettings()
    offOutput()
    offDraft()
    void states.then((off) => off())
    startedFor = null
    turn++
    clear()
    showStyles()
    void api.themeCodeStop().catch(() => {})
  }
}
