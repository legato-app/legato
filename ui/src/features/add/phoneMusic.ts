import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { reportError } from '../../shared/diag'
import { oneAtATime } from '../../shared/bridge'
import { onScreen } from '../../shared/screen'
import { msg } from '../../shared/i18n/i18n'
import type { PhoneBridge } from './phoneMic'

/** Android's side of the phone's songs (`MainActivity.kt`, the app's own page only). */
const bridge = () => (globalThis as unknown as { LegatoMusic?: PhoneBridge }).LegatoMusic

const question = oneAtATime()

/** Android's own refusal, with "Open app info" after it. */
export const MUSIC_REFUSED = msg('Android keeps Legato away from your music. Allow it in Legato’s app info › Permissions.')

/** Android's answer: the folders a phone keeps songs in (a JSON list of paths), or "no" when Legato may not read them. */
export function folderList(answer: unknown): string[] | null {
  if (typeof answer !== 'string' || answer === 'no') return null
  try {
    const list: unknown = JSON.parse(answer)
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string' && f.startsWith('/')) : null
  } catch {
    return null
  }
}

/**
 * The phone's song folders (Music, Download) once Android lets Legato read them, its own dialog the first time; null
 * when refused. 'check' shows no dialog. No bridge (a PC, the demo): null.
 */
export function phoneFolders(how: 'ask' | 'check' = 'ask', music = bridge()): Promise<string[] | null> {
  return music ? question(music, how, folderList) : Promise.resolve(null)
}

/** Refused, then allowed in Android's settings: `then` runs as the user comes back. Returns the way out. */
export const onceAllowed = (then: () => void, music = bridge()) => onScreen((on) => on && void phoneFolders('check', music).then((folders) => folders && then()))

/** Shown when the picked folder has no real path or doesn't read (Downloads, Drive, a folder Android hides). */
export const FOLDER_UNREADABLE = msg('Legato can’t read this folder: pick one on the phone or its SD card.')

/** Android's folder picker (`MainActivity.kt`, `FolderTree.kt`), the app's own page only. */
const folderBridge = () => (globalThis as unknown as { LegatoFolder?: PhoneBridge }).LegatoFolder

const picking = oneAtATime()

/** What Android answers once its picker closes: the picked tree, or why there is none. */
export type PickedTree = { authority: string; id: string; volumes: Record<string, string> }

export function treeOf(answer: unknown): PickedTree | 'refused' | 'cancel' {
  if (answer === 'no') return 'refused'
  if (typeof answer !== 'string') return 'cancel'
  try {
    const tree: unknown = JSON.parse(answer)
    if (!tree || typeof tree !== 'object') return 'cancel'
    const { authority, id, volumes } = tree as Record<string, unknown>
    if (typeof authority !== 'string' || typeof id !== 'string' || !volumes || typeof volumes !== 'object') return 'cancel'
    const named = Object.entries(volumes).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    return { authority, id, volumes: Object.fromEntries(named) }
  } catch {
    return 'cancel'
  }
}

/**
 * A folder of the user's choice on the phone or its SD card: the songs permission (Android's dialog the first time),
 * then Android's folder picker, then its real path from Rust. 'refused': no permission; 'unreadable': no path Legato can
 * read; 'cancel': nothing picked, or no bridge (a PC, the demo).
 */
export async function pickPhoneFolder(folder = folderBridge(), realPath = api.pickedFolder): Promise<{ path: string } | 'refused' | 'unreadable' | 'cancel'> {
  if (!folder) return 'cancel'
  const tree = await picking(folder, 'pick', treeOf)
  if (typeof tree === 'string') return tree
  const path = await realPath(tree.authority, tree.id, tree.volumes)
  return path ? { path } : 'unreadable'
}

/** The watched folders with the phone's added, each once. */
export const withPhone = (folders: string[], phone: string[]) => [...new Set([...folders, ...phone])]

/**
 * Songs come by USB or from other apps while Legato is closed, past the folder watcher: scanned again at launch, only
 * while Android still lets Legato read them (a scan that reads nothing takes their songs out of the library).
 */
export async function rescanPhone(music = bridge()) {
  if (!music || !(await api.localFolders()).length || !(await phoneFolders('check', music))) return
  await api.rescanLocal()
  await useStore.getState().refreshChanged()
}

/** Deferred start (app/deferred.ts): the scan runs on its own, the ready signal doesn't wait for it. */
export async function startPhoneMusic(): Promise<() => void> {
  void rescanPhone().catch((e) => reportError('library', e, 'The phone’s songs were not scanned again'))
  return () => {}
}
