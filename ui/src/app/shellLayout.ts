import { useMemo } from 'react'
import { create } from 'zustand'
import { usePlugins } from '../features/plugins/pluginStore'
import { useShallow } from 'zustand/react/shallow'
import { tr } from '../shared/i18n/i18n'
import { useNarrow, usePhone } from '../shared/phone'
import { phoneApp } from '../shared/platform'
import { layoutOn, resolveLayout, withHiddenParts, withPluginPanels, withThemeSlots, type Pages, type Placement } from '../shared/theme/layout'
import { useArrangeDraft } from './arrangeDraft'
import { useSettings } from './settings'
import { runningOutput, useCodeLayout, useCodeSlotNames, useThemeCode } from './themeCodeOutput'
import { useStore } from './store'

/** A layout that broke while being drawn: the app's own for the rest of this run. */
export const useLayoutFailure = create(() => ({ failed: false }))

export function dropLayout() {
  useArrangeDraft.setState({ draft: null })
  useLayoutFailure.setState({ failed: true })
  useStore.getState().notify(tr('This theme’s layout didn’t work: the default layout is back'), { kind: 'error' })
}

/** The arrangement on screen: the one being arranged, else the theme's code's, else the theme's, unless themes may not
 *  arrange the app or it broke; a phone keeps its own. */
export function useShellLayout(): Placement {
  const allowed = useSettings((s) => s.settings.themeLayouts)
  const own = useSettings((s) => s.current().layout)
  const layout = useCodeLayout() ?? own
  const failed = useLayoutFailure((s) => s.failed)
  const phone = usePhone()
  const plugins = usePlugins((s) => s.list)
  const slots = useCodeSlotNames()
  // Not drawn by a window narrowed meanwhile: the phone's own, as for a theme's.
  const draft = useArrangeDraft((state) => (phone ? null : state.draft))
  // The app's own arrangement stays `DEFAULT_LAYOUT` itself: a copy would pass for a theme's (LayoutBoundary).
  return useMemo(() => withThemeSlots(withPluginPanels(draft ?? resolveLayout(allowed && !failed ? layout : undefined, phone), plugins), slots), [draft, allowed, failed, layout, phone, plugins, slots])
}

/** Now Playing's pages: the arrangement's, with the parts the user hid. */
export function useNowPlayingPages(pages: Pages): Pages {
  const hiddenParts = useSettings(useShallow((s) => s.settings.hiddenParts))
  return useMemo(() => withHiddenParts(pages, hiddenParts), [hiddenParts, pages])
}

/** Is the shell drawn another way than the app's own right now (for a menu, built outside React)? */
export function shellLayoutOn() {
  const { settings, current } = useSettings.getState()
  const layout = runningOutput(useThemeCode.getState())?.layout ?? current().layout
  return !phoneApp && !useLayoutFailure.getState().failed && layoutOn(settings.themeLayouts, layout)
}

/** The menu's way back: the setting off (on every synced PC), said, with a way to undo it. The theme keeps its layout. */
export function turnLayoutsOff() {
  const turn = (themeLayouts: boolean) => useSettings.getState().update({ themeLayouts })
  turn(false)
  useStore.getState().notify(tr('Themes no longer arrange the app'), { kind: 'info', action: { label: tr('Undo'), run: () => turn(true) } })
}

/** Settings is a space of its own: its sections in the sidebar's place, no right panel. Not on a phone, nor while the app is
 *  arranged (its usual columns are what one arranges). */
export function useSettingsSpace() {
  const open = useStore((state) => state.view.name === 'settings')
  const arranging = useArrangeDraft((state) => state.draft !== null)
  return !usePhone() && open && !arranging
}

/** No right panel to open (a narrow window, Settings, a theme without it): what it holds is Now Playing's and the floating card's. */
export function useSidePanelAway() {
  const narrow = useNarrow()
  const hidden = useShellLayout().hidden.includes('sidePanel')
  const settings = useSettingsSpace()
  return narrow || hidden || settings
}
