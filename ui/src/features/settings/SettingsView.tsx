import { ShortcutsSection } from './ShortcutsSection'
import { ArrowsClockwise, Database, MusicNotes, Devices, Fingerprint, GearSix, SquaresFour, Info, Keyboard, MagnifyingGlass, PaintBrush, Plugs, SpeakerHigh } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useStore, type SettingsSection } from '../../app/store'
import { PageHeader } from '../../shared/ui/PageHeader'
import { SourcesView } from '../sources/SourcesView'
import { SyncSection } from '../syncmode/SyncSection'
import { AboutSection } from './AboutSection'
import { searchSettings, shownHere, type SettingEntry } from './search'
import { CATEGORIES, categoryOf, type Category } from './catalog'
import { tr } from '../../shared/i18n/i18n'
import { useDesktopSupport } from '../../shared/desktopSupport'
import { phoneApp } from '../../shared/platform'
import { DESKTOP_ONLY_SECTIONS } from './desktopOnly'
import { isCutSection } from '../../shared/liteCuts'
import { PageOf } from './SettingsRows'
import { ShieldSection } from './ShieldSection'
import { PrivacySection } from './PrivacySection'
import { GeneralSection } from './GeneralSection'
import { Appearance } from './AppearanceSection'
import { PlaybackSection } from './PlaybackSection'

const ICONS: Record<Category, ReactNode> = {
  general: <GearSix size={15} />,
  playback: <SpeakerHigh size={15} />,
  appearance: <PaintBrush size={15} />,
  player: <MusicNotes size={15} />,
  features: <SquaresFour size={15} />,
  devices: <Devices size={15} />,
  library: <Database size={15} />,
  sources: <Plugs size={15} />,
  sync: <ArrowsClockwise size={15} />,
  privacy: <Fingerprint size={15} />,
  shortcuts: <Keyboard size={15} />,
  about: <Info size={15} />,
}
const sections = CATEGORIES.map((c) => ({ ...c, icon: ICONS[c.id] }))

/** Pages drawn from groups (the catalog places them); the others are their own component. */
const GROUPED: ReadonlySet<Category> = new Set(['general', 'playback', 'appearance', 'player', 'features', 'devices', 'library'])

/** Search box over the section list: results replace it while typing, Enter opens the first. */
function SettingsSearch({ onPick }: { onPick: (e: SettingEntry) => void }) {
  const [q, setQ] = useState('')
  const { selfUpdate, flatpak } = useDesktopSupport()
  const hits = searchSettings(q).filter((entry) => shownHere(entry, { phone: phoneApp, selfUpdate, flatpak })).slice(0, 12)
  const pick = (e: SettingEntry) => {
    setQ('')
    onPick(e)
  }
  return (
    <>
      <label className="mb-2 flex w-full items-center gap-2 rounded-full border border-line px-3 py-1.5 text-ink-3 focus-within:border-ink-3">
        <MagnifyingGlass size={14} />
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' && hits[0] ? pick(hits[0]) : e.key === 'Escape' && setQ(''))} placeholder={tr('Search settings')} aria-label={tr('Search settings')} className="min-w-0 flex-1 bg-transparent text-[0.8125rem] text-ink outline-none placeholder:text-ink-3" />
      </label>
      {q.trim() && (
        <div className="flex flex-col gap-px">
          {hits.length === 0 && <p className="px-2 py-2 text-xs text-ink-3">{tr('No setting matches.')}</p>}
          {hits.map((e) => (
            <button key={`${e.section}/${e.label}`} onClick={() => pick(e)} className="flex flex-col rounded-md px-2 py-1.5 text-start hover:bg-raised">
              <span className="text-[0.8125rem]">{tr(e.name ?? e.label)}</span>
              <span className="kicker">{tr(sections.find((s) => s.id === e.section)!.label)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export function SettingsView({ section }: { section: SettingsSection }) {
  const go = useStore((s) => s.go)
  const focus = useStore((s) => (s.view.name === 'settings' ? s.view.focus : undefined))
  // A setting opened by name lands on its page, wherever the caller thought it was (the catalog decides). A page this
  // build leaves out (a screen saved elsewhere): General.
  const wanted = (focus && categoryOf(focus)) || section
  const page = isCutSection(wanted) ? 'general' : wanted
  const content = useRef<HTMLDivElement>(null)
  // Set up once, signed out since (expired session): Accounts says so.
  const signIn = useStore((s) => Object.values(s.status).some((x) => x.configured && !x.connected))
  // Search result opened: bring the setting into view and flash it.
  useEffect(() => {
    if (!focus) return
    const el = [...(content.current?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])].find((x) => x.dataset.setting === focus)
    if (!el) return
    // Folded groups (Hi-Fi extras, the phone's rare ones, one in the other): opened first, a closed one shows nothing.
    for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash')
    void el.offsetWidth
    el.classList.add('flash')
  }, [focus, page])
  return (
    <>
      <PageHeader kicker={tr('Settings')} title={tr(sections.find((s) => s.id === (isCutSection(section) ? page : section))!.label)} />
      {/* Narrow (small window): sections in rows above the page, not a squeezed column.
          The container is a wrapper: an element can't query its own width. */}
      <div className="@container flex min-h-0 flex-1 flex-col">
      {/* The phone scrolls the sections' row with the page: fixed, it took half the screen. The page's bleed (room for
          focus rings) moves here: on the content it overflowed sideways, and the row shifted under the left edge. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 @2xl:flex-row @2xl:gap-9 phone:-mx-2 phone:overflow-y-auto phone:px-2">
        <nav className="flex shrink-0 flex-wrap gap-px @2xl:w-52 @2xl:flex-col @2xl:flex-nowrap">
          <SettingsSearch onPick={(e) => go({ name: 'settings', section: e.section, focus: e.label })} />
          {/* The phone: the sections in one row scrolled sideways, to the scroller's edges (they took four rows). Wider
              than its scroller (-mx-4) moved the whole page 8 px sideways. no-scrollbar plain: not a utility, no variant. */}
          <div className="no-scrollbar contents phone:-mx-2 phone:flex phone:w-[calc(100%+1rem)] phone:gap-1.5 phone:overflow-x-auto phone:px-2">
            {sections.filter((s) => (!phoneApp || !DESKTOP_ONLY_SECTIONS.has(s.id)) && !isCutSection(s.id)).map((s) => (
              <button key={s.id} aria-current={s.id === page ? 'page' : undefined} onClick={() => go({ name: 'settings', section: s.id })} className={`flex items-center gap-3 rounded-lg px-3 py-2 text-start phone:min-h-10 phone:shrink-0 phone:gap-2 phone:rounded-full phone:whitespace-nowrap ${s.id === (isCutSection(section) ? page : section) ? 'bg-raised font-semibold' : 'text-ink-2 hover:text-ink'}`}>
                {s.icon} <span className="flex-1">{tr(s.label)}</span>
                {s.id === 'sources' && signIn && <span title={tr('A service needs you to sign in again')} className="size-2 rounded-full bg-danger" />}
              </button>
            ))}
          </div>
        </nav>
        {/* Its own width decides the rows' layout (@max-lg): the phone, a small window or the sections' column beside it. */}
        <div ref={content} className="@container -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-8 phone:mx-0 phone:flex-none phone:overflow-visible phone:px-0">
          {GROUPED.has(page) && (
            <PageOf.Provider value={page}>
              <div data-settings-page className={`flex flex-col gap-6 ${page === 'appearance' ? '' : 'max-w-190'}`}>
                {/* Over the folded groups at the page's foot (styles.css shows it when there is one). */}
                <h2 data-fold-head className="hidden pt-2 text-base font-semibold" style={{ order: 999 }}>
                  {tr('Advanced')}
                </h2>
                <GeneralSection />
                <PlaybackSection />
                <Appearance />
              </div>
            </PageOf.Provider>
          )}
          {page === 'sources' && <SourcesView />}
          {page === 'sync' && <SyncSection />}
          {page === 'privacy' && (
            <div className="flex flex-col gap-8">
              <ShieldSection />
              <PrivacySection />
            </div>
          )}
          {page === 'shortcuts' && <ShortcutsSection />}
          {page === 'about' && <AboutSection />}
        </div>
      </div>
      </div>
    </>
  )
}
