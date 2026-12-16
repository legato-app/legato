/**
 * The shell's side of a theme's code (plan-v2 "Theme code"): what the running code changed, read by the parts it
 * changes. Only `features/settings/themeCodeHost.ts` writes it. While the app is being arranged by hand, its layout,
 * classes and CSS pause, and come back at Done.
 */
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { ClassSurface, CodeOutput } from '../shared/theme/codeOutput'
import { useArrangeDraft } from './arrangeDraft'

interface ThemeCodeState {
  /** The code running now (`theme.<theme id>`), null when none does. */
  running: string | null
  /** What each run changed, by its id: calls can come before the start's answer says which one runs. */
  outputs: Record<string, CodeOutput>
}

/** How Rust names a theme's code (`music_plugins::theme::ID_PREFIX`): a call from one, not from a plugin. */
export const isThemeCode = (plugin: string) => plugin.startsWith('theme.')

export const useThemeCode = create<ThemeCodeState>(() => ({ running: null, outputs: {} }))

/** What the code running now changed. */
export const runningOutput = (state: ThemeCodeState): CodeOutput | undefined => (state.running ? state.outputs[state.running] : undefined)

const NONE = ''

/** The class names the running code puts on one of the shell's surfaces, as one className; none while arranging. */
export function useCodeClasses(surface: ClassSurface): string {
  const arranging = useArrangeDraft((state) => state.draft !== null)
  const names = useThemeCode((state) => runningOutput(state)?.classes[surface]?.join(' ') ?? NONE)
  return arranging ? NONE : names
}

/** The names of the parts the running code filled (`theme.slot`), drawn where a layout names them. */
export const useCodeSlotNames = () => useThemeCode(useShallow((state) => Object.keys(runningOutput(state)?.slots ?? {})))

/** What one of the running code's parts holds. */
export const useCodeSlot = (name: string) => useThemeCode((state) => runningOutput(state)?.slots[name])

/** The layout the running code set, in place of the theme's own; none while arranging (the draft is drawn). */
export const useCodeLayout = () => useThemeCode((state) => runningOutput(state)?.layout ?? null)
