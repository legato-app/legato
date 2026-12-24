import { ArrowCounterClockwise, CaretDown, Copy } from '@phosphor-icons/react'
import { createContext, useContext, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { DEFAULTS, type Settings } from '../../shared/theme/theme'
import { onMenu } from '../../shared/ui/ContextMenu'
import { SettingToggle, type SwitchSetting } from './SettingToggle'
import { copyText } from '../../app/copyText'
import { groupDef, labelOf, type Category } from './catalog'
import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { DESKTOP_ONLY, PHONE_ONLY } from './desktopOnly'
import { PHONE_FOLDED } from './phoneFold'
import { usePhone } from '../../shared/phone'
import { ROW, ROW_TEXT } from './rowStyle'
import { isCutSetting } from '../../shared/liteCuts'

/** The page the three grouped sections draw into (catalog.ts): a group shows only on its own page. */
export const PageOf = createContext<Category | null>(null)

/**
 * title: English, the group's id (catalog.ts, search, data-setting); shown translated. Its page and its rank come from
 * the catalog, whatever section function holds its JSX. Advanced (or, on the phone, a rare one: phoneFold.ts): folded at
 * the page's foot under one heading. bare: no heading or box (the theme studio).
 */
export function Group({ title, count, hint, bare, children }: { title: string; count?: number; hint?: string; bare?: boolean; children: ReactNode }) {
  const phone = usePhone()
  const page = useContext(PageOf)
  const def = groupDef(title)
  if ((phoneApp && DESKTOP_ONLY.has(title)) || isCutSetting(title)) return null
  // Not in the catalog (the tests forbid it): General, rather than nowhere.
  if (page && (def?.category ?? 'general') !== page) return null
  const rank = def?.index ?? 0
  if (bare)
    return (
      <div data-setting={title} style={{ order: rank }} className="flex flex-col gap-7">
        {children}
      </div>
    )
  if (def?.advanced || (phone && PHONE_FOLDED.has(title)))
    return (
      <details data-setting={title} data-fold style={{ order: 1000 + rank }} className="group/fold border-b border-line-soft">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 truncate">
            {tr(labelOf(title))}
            {count !== undefined && ` · ${count}`}
          </span>
          {hint && <span className="kicker shrink-0">{hint}</span>}
          <CaretDown size={16} className="shrink-0 text-ink-3 transition-transform group-open/fold:rotate-180" />
        </summary>
        <div className="pb-4">{children}</div>
      </details>
    )
  return (
    <section data-setting={title} style={{ order: rank }} className="flex flex-col gap-2.5 rounded-lg">
      <div className="flex items-center justify-between">
        <h2 className="kicker group-title">
          {tr(labelOf(title))}
          {count !== undefined && ` · ${count}`}
        </h2>
        {hint && <span className="kicker">{hint}</span>}
      </div>
      {children}
    </section>
  )
}

/** `toggle`: the row's control is its setting's switch; else the control is given. */
type RowProps = { label: string; sub?: string; preview?: ReactNode } & ({ toggle: true; setting: SwitchSetting; children?: never } | { toggle?: false; setting?: keyof Settings; children: ReactNode })

/**
 * label: English, the setting's id (search, data-setting); shown translated. preview = live picture of what the setting
 * changes. setting = the key it edits: "Reset" shows once it's off its default.
 */
export function Row({ label, sub, children, preview, setting, toggle }: RowProps) {
  const changed = useSettings((st) => !!setting && JSON.stringify(st.settings[setting]) !== JSON.stringify(DEFAULTS[setting]))
  if ((phoneApp ? DESKTOP_ONLY : PHONE_ONLY).has(label) || isCutSetting(label)) return null
  return (
    <div
      data-setting={label}
      onContextMenu={onMenu(() => [
        setting && { label: tr('Back to the default'), icon: <ArrowCounterClockwise size={16} />, disabled: !changed, onSelect: () => useSettings.getState().update({ [setting]: DEFAULTS[setting] }) },
        { label: tr('Copy name'), icon: <Copy size={16} />, onSelect: () => void copyText(tr(labelOf(label)), tr('Name copied')) },
      ])}
      // A narrow pane (the phone, a small window) keeps the words at least half the row: a wide control goes under them.
      className={ROW}
    >
      <div className={ROW_TEXT}>
        <p className="flex items-center gap-2 text-[0.8125rem] font-medium">
          {tr(labelOf(label))}
          {changed && (
            <button type="button" onClick={() => useSettings.getState().update({ [setting!]: DEFAULTS[setting!] })} title={tr('Back to the default')} className="flex items-center gap-1 rounded-full bg-raised px-2 py-px text-[0.6875rem] font-normal text-ink-2 hover:text-ink">
              <ArrowCounterClockwise size={11} /> {tr('Reset')}
            </button>
          )}
        </p>
        {sub && <p className="text-xs text-ink-2">{sub}</p>}
      </div>
      {/* The phone: no room for a picture, it sent the switch under the words. */}
      {preview && <div className="contents phone:hidden">{preview}</div>}
      {toggle ? <SettingToggle setting={setting} label={label} /> : children}
    </div>
  )
}
