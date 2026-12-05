import type { SettingsSection } from '../../app/store'
import { comboLabel, OFFERED_ACTIONS } from '../../app/keys'
import { msg, tr } from '../../shared/i18n/i18n'
import { categoryOf, labelOf, SELF_UPDATE_SETTINGS, SETTINGS } from './catalog'
import { DESKTOP_ONLY, DESKTOP_ONLY_SECTIONS, PHONE_ONLY } from './desktopOnly'
import { fold } from '../../shared/format'
import { isCutSection, isCutSetting } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'

/**
 * One searchable setting. label = its id (catalog.ts: its data-setting, found and highlighted on open), name = the text
 * shown when it has another. Label and keywords are matched in English and in the interface's language.
 */
export interface SettingEntry {
  section: SettingsSection
  label: string
  keywords?: string
  /** Matched as is (key names). */
  extra?: string
  /** The group it sat in before (catalog.ts): its old name still finds it. */
  was?: string
  /** Shown text when it differs from label (the id): both are searched. */
  name?: string
}

/** Every setting of the catalog, on its page, then the shortcuts (one entry per action). */
export const SETTINGS_INDEX: SettingEntry[] = [
  ...SETTINGS.filter((e) => (phoneApp || !PHONE_ONLY.has(e.id)) && !isCutSetting(e.id) && !isCutSection(categoryOf(e.id) ?? 'general')).map((e): SettingEntry => ({ section: categoryOf(e.id) ?? 'general', label: e.id, name: labelOf(e.id) === e.id ? undefined : labelOf(e.id), keywords: e.keywords, was: e.was })),
  ...OFFERED_ACTIONS.map((a): SettingEntry => ({ section: 'shortcuts', label: a.label, keywords: msg('keyboard shortcut hotkey global background'), extra: a.keys ? comboLabel(a.keys) : undefined })),
]

/**
 * False for an entry whose row this copy doesn't have: a PC's own on a phone, the updates' switch where the app can't
 * install them (a Linux .deb or .rpm), open at startup in Flatpak's sandbox. The last two asked at run time
 * (`desktop.rs`).
 */
export function shownHere({ label, section }: SettingEntry, { phone, selfUpdate, flatpak }: { phone: boolean; selfUpdate: boolean; flatpak: boolean }): boolean {
  if (!selfUpdate && SELF_UPDATE_SETTINGS.has(label)) return false
  if (flatpak && label === 'Open at startup') return false
  return !phone || !(DESKTOP_ONLY.has(label) || DESKTOP_ONLY_SECTIONS.has(section))
}

/** Entries where every word typed appears in the label or keywords (English or the interface's language); label matches first. */
export function searchSettings(query: string, index = SETTINGS_INDEX): SettingEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const label = (e: SettingEntry) => fold(`${e.label} ${tr(e.label)}${e.name ? ` ${e.name} ${tr(e.name)}` : ''}`)
  const hits = index.filter((e) => {
    const text = `${label(e)} ${fold(`${e.keywords ?? ''} ${e.keywords ? tr(e.keywords) : ''} ${e.extra ?? ''} ${e.was ? `${e.was} ${tr(e.was)}` : ''}`)}`
    return words.every((w) => text.includes(w))
  })
  const inLabel = (e: SettingEntry) => words.every((w) => label(e).includes(w))
  return [...hits.filter(inLabel), ...hits.filter((e) => !inLabel(e))]
}
