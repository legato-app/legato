import { create } from 'zustand'
import type { PluginInfo } from '../../shared/api'
import type { PanelNode, PluginCommand } from './panel'

/** Installed plugins and what each running one added. Apart from `host.ts`, which fills it: the shell's layout reads it at
 *  launch, the host waits for the first screen (`app/deferred.ts`). */
interface PluginsState {
  list: PluginInfo[]
  commands: Record<string, PluginCommand[]>
  panels: Record<string, PanelNode[]>
  styles: Record<string, string>
}

export const usePlugins = create<PluginsState>(() => ({ list: [], commands: {}, panels: {}, styles: {} }))
