import { create } from 'zustand'
import { api, type ServerStatus } from '../../shared/api'

/** Your music servers (Settings › Accounts): what Rust says, and which one syncs now. */
export const useServers = create<{ list: ServerStatus[]; syncing: string | null; refresh: () => Promise<void> }>((set) => ({
  list: [],
  syncing: null,
  refresh: async () => set({ list: await api.serverStatus().catch(() => []) }),
}))

/** A server's playlist that takes adds and removals from here: a signed-in Subsonic kind's (Jellyfin, Plex: not yet). */
export const takesEdits = (p: { custom: boolean; source: string; sourceId: string }) => !p.custom && p.source === 'server' && useServers.getState().list.some((s) => s.kind === 'subsonic' && p.sourceId.startsWith(`${s.key}:`))
