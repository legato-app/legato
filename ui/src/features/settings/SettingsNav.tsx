import { ArrowsClockwise, Database, Devices, Fingerprint, GearSix, Info, Keyboard, MusicNotes, PaintBrush, Plugs, SpeakerHigh, SquaresFour } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type KeyboardEvent as KeyPress, type ReactNode } from 'react'
import { leaveLibrary } from '../../app/places'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { useCodeClasses } from '../../app/themeCodeOutput'
import { useDesktopSupport } from '../../shared/desktopSupport'
import { tr } from '../../shared/i18n/i18n'
import { isCutSection } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'
import { RoundButton } from '../../shared/ui/controls'
import { CaretLeft } from '../../shared/ui/directional'
import { SearchField } from '../../shared/ui/Field'
import { radioTarget } from '../../shared/ui/radio'
import { CATEGORIES, pageShown, type Category } from './catalog'
import { DESKTOP_ONLY_SECTIONS } from './desktopOnly'
import { leaveSettings } from './leave'
import { searchSettings, shownHere, type SettingEntry } from './search'

const ICONS: Record<Category, ReactNode> = {
  general: <GearSix />,
  playback: <SpeakerHigh />,
  appearance: <PaintBrush />,
  player: <MusicNotes />,
  features: <SquaresFour />,
  devices: <Devices />,
  library: <Database />,
  sources: <Plugs />,
  sync: <ArrowsClockwise />,
  privacy: <Fingerprint />,
  shortcuts: <Keyboard />,
  about: <Info />,
}
const SECTIONS = CATEGORIES.filter((c) => (!phoneApp || !DESKTOP_ONLY_SECTIONS.has(c.id)) && !isCutSection(c.id))
export const sectionLabel = (id: Category) => tr(CATEGORIES.find((c) => c.id === id)!.label)

/** Search box over the section list: results show under it while typing, Enter opens the first. */
export function SettingsSearch() {
  const go = useStore((s) => s.go)
  const [q, setQ] = useState('')
  const { selfUpdate, flatpak } = useDesktopSupport()
  const hits = searchSettings(q).filter((entry) => shownHere(entry, { phone: phoneApp, selfUpdate, flatpak })).slice(0, 12)
  const pick = (e: SettingEntry) => {
    setQ('')
    go({ name: 'settings', section: e.section, focus: e.label })
  }
  return (
    <>
      <SearchField className="mb-2 w-full shrink-0" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' && hits[0] ? pick(hits[0]) : e.key === 'Escape' && setQ(''))} placeholder={tr('Search settings')} aria-label={tr('Search settings')} />
      {q.trim() && (
        <div className="-m-1 flex min-h-0 shrink-0 flex-col gap-px p-1">
          {hits.length === 0 && <p className="px-2 py-2 text-xs text-ink-3">{tr('No setting matches.')}</p>}
          {hits.map((e) => (
            <button key={`${e.section}/${e.label}`} onClick={() => pick(e)} className="flex shrink-0 flex-col rounded-md px-2 py-1.5 text-start hover:bg-raised">
              <span className="text-[0.8125rem]">{tr(e.name ?? e.label)}</span>
              <span className="kicker">{sectionLabel(e.section)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** The arrows walk the sections, Enter opens one (radio.ts' rule, without its picking on the way). */
function walkSections(event: KeyPress<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.documentElement.classList.contains('living-room')) return
  const sections = [...event.currentTarget.querySelectorAll('button')]
  const to = radioTarget(event.key, sections.indexOf(event.target as HTMLButtonElement), sections.length)
  if (to === null) return
  event.preventDefault()
  sections[to].focus()
}

/** The sections, one under the other in the column, or `row`: chips scrolled sideways, to the scroller's edges. The open one
 *  is brought into sight. */
export function SettingsSections({ row = false }: { row?: boolean }) {
  const go = useStore((s) => s.go)
  const page = useStore((s) => (s.view.name === 'settings' ? pageShown(s.view.section, s.view.focus) : 'general'))
  // Set up once, signed out since (expired session): Accounts says so.
  const signIn = useStore((s) => Object.values(s.status).some((x) => x.configured && !x.connected))
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [page])
  // Wider than its scroller (-mx-4) moved the whole page 8 px sideways. -m-1 p-1: room for the focus ring, which a scroller
  // clips. no-scrollbar plain: not a utility, no variant.
  const list = row ? 'no-scrollbar -m-1 flex shrink-0 gap-1.5 overflow-x-auto p-1 phone:-mx-2 phone:w-[calc(100%+1rem)] phone:px-2' : 'flex shrink-0 flex-col gap-px pt-1'
  const item = row ? 'min-h-10 shrink-0 gap-2 rounded-full py-2 whitespace-nowrap [&_svg]:size-4' : 'min-h-9 gap-3 rounded-md py-1.5 font-medium [&_svg]:size-4.5 [@media(max-height:700px)]:min-h-7.5 [@media(max-height:700px)]:py-1'
  return (
    <nav ref={nav} aria-label={tr('Settings')} onKeyDown={walkSections} className={list}>
      {SECTIONS.map((s) => (
        <button key={s.id} aria-current={s.id === page ? 'page' : undefined} onClick={() => go({ name: 'settings', section: s.id })} className={`flex items-center px-3 text-start text-sm [&_svg]:shrink-0 ${item} ${s.apart && !row ? 'mt-3 [@media(max-height:700px)]:mt-1' : ''} ${s.id === page ? `bg-raised text-ink ${row ? 'font-semibold' : ''}` : 'text-ink-2 hover:text-ink'}`}>
          {ICONS[s.id]} <span className="min-w-0 flex-1">{tr(s.label)}</span>
          {s.id === 'sources' && signIn && <span title={tr('A service needs you to sign in again')} className="size-2 rounded-full bg-danger" />}
        </button>
      ))}
    </nav>
  )
}

/** Settings' own column, in the sidebar's place and at its width: the way back to the music, the search, the sections. */
export function SettingsNav({ fixedWidth }: { fixedWidth?: number }) {
  const saved = useSettings((s) => s.settings.sidebarWidth)
  const codeClasses = useCodeClasses('sidebar')
  // The library open wide stood in for the page: opening Settings closes it, as any page does (Sidebar, away here).
  useEffect(() => void leaveLibrary(), [])
  return (
    <aside data-surface="sidebar" aria-label={tr('Settings')} style={{ width: fixedWidth ?? saved }} className={`flex shrink-0 flex-col scroll-quiet overflow-y-auto rounded-lg bg-panel p-3 [@media(max-height:700px)]:py-2 ${codeClasses}`}>
      <div className="flex shrink-0 items-center gap-1.5 pb-3 [@media(max-height:700px)]:pb-2">
        <RoundButton label={tr('Back to your music')} kind="plain" size="sm" className="nudge-l" onClick={leaveSettings}>
          <CaretLeft size={16} weight="bold" />
        </RoundButton>
        <h2 className="text-base font-medium">{tr('Settings')}</h2>
      </div>
      <SettingsSearch />
      <SettingsSections />
    </aside>
  )
}
