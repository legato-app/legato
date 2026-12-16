/**
 * The right-click menus for what the first screen draws (title bar, sidebar, player bar, up next), loaded on the first
 * right-click: menus.tsx and what it imports (the visualizer's looks, the editor, the share dialog…) stay out of launch.
 */
import type { MenuEntry } from '../shared/ui/ContextMenu'

type Menus = typeof import('./menus')
const menus = (): Promise<Menus> => import('./menus')

/** `menus.tsx`'s builder `name`, called with these arguments once loaded. */
const later =
  <K extends { [N in keyof Menus]: Menus[N] extends (...args: never[]) => MenuEntry[] ? N : never }[keyof Menus]>(name: K) =>
  (...args: Parameters<Menus[K]>): Promise<MenuEntry[]> =>
    menus().then((m) => (m[name] as (...a: Parameters<Menus[K]>) => MenuEntry[])(...args))

export const appMenu = later('appMenu')
export const navMenu = later('navMenu')
export const playerMenu = later('playerMenu')
export const trackMenu = later('trackMenu')
export const playlistMenu = later('playlistMenu')
export const playlistsMenu = later('playlistsMenu')
export const folderMenu = later('folderMenu')
export const shaped = later('shaped')
