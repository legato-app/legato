import { useEffect, useLayoutEffect, useRef } from 'react'
import { useArrangeDraft } from '../../app/arrangeDraft'
import { scrollToTop } from '../../app/scrollMemory'
import { useSettingsSpace } from '../../app/shellLayout'
import { inText } from '../../app/shortcuts'
import { useStore, type SettingsSection } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { PageHeader } from '../../shared/ui/PageHeader'
import { SourcesView } from '../sources/SourcesView'
import { SyncSection } from '../syncmode/SyncSection'
import { AboutSection } from './AboutSection'
import { Appearance } from './AppearanceSection'
import { pageShown, type Category } from './catalog'
import { firstRow, useExplained } from './explained'
import { GeneralSection } from './GeneralSection'
import { escapeLeaves, leaveSettings } from './leave'
import { PlaybackSection } from './PlaybackSection'
import { PrivacySection } from './PrivacySection'
import { sectionLabel, SettingsSearch, SettingsSections } from './SettingsNav'
import { PageOf } from './SettingsRows'
import { ShieldSection } from './ShieldSection'
import { ShortcutsSection } from './ShortcutsSection'

// The column in the sidebar's place comes with the page (app/pages.ts): one chunk.
export { SettingsNav } from './SettingsNav'

/** Pages drawn from groups (the catalog places them); the others are their own component. */
const GROUPED: ReadonlySet<Category> = new Set(['general', 'playback', 'appearance', 'player', 'features', 'devices', 'library'])

/** The row under the pointer or the keyboard is the one explained; the last one stays while neither is on a row. */
function explainRowAt(target: EventTarget) {
  const row = (target as Element).closest<HTMLElement>('[data-row]')
  if (row) useExplained.setState({ row: row.dataset.row! })
}

const holdBox = (box: HTMLElement | null) => useExplained.setState({ box })

export function SettingsView({ section }: { section: SettingsSection }) {
  const space = useSettingsSpace()
  const view = useStore((s) => s.view)
  const focus = view.name === 'settings' ? view.focus : undefined
  const page = pageShown(section, focus)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => scrollToTop(content.current), [page])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Arranging the app has its own Escape.
      const covered = useArrangeDraft.getState().draft !== null || !!document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
      if (!escapeLeaves(event, { typing: inText(event.target), recording: !!document.body.dataset.recording, covered })) return
      // Living-room mode's own Escape goes back too: once is enough.
      event.preventDefault()
      leaveSettings()
    }
    // Capture: asked before Escape has closed what is open.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  // Until a row is pointed at: the first one.
  useEffect(() => useExplained.setState({ row: firstRow([...(content.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])])?.dataset.row ?? null }), [page])
  // Search result opened: bring the setting into view and flash it. `view`: the same one asked for again too.
  useEffect(() => {
    if (!focus) return
    const el = [...(content.current?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])].find((x) => x.dataset.setting === focus)
    if (!el) return
    // Folded groups (Hi-Fi extras, the phone's rare ones, one in the other): opened first, a closed one shows nothing.
    for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true
    // A whole group searched for: its first row.
    explainRowAt(el.querySelector('[data-row]') ?? el)
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    // The result pressed is gone: Tab goes on from the setting, and a screen reader says it. The flash is its ring.
    el.tabIndex = -1
    el.style.outline = 'none'
    el.focus({ preventScroll: true })
    el.classList.remove('flash')
    void el.offsetWidth
    el.classList.add('flash')
  }, [focus, page, view])
  return (
    <>
      <PageHeader kicker={space ? undefined : tr('Settings')} title={sectionLabel(page)} />
      {/* The phone scrolls the sections' row with the page: fixed, it took half the screen. The page's bleed (room for
          focus rings) moves here: on the content it overflowed sideways, and the row shifted under the left edge. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 phone:-mx-2 phone:overflow-y-auto phone:px-2">
        {/* No column of its own (the phone, the app being arranged): the search and the sections over the page. */}
        {!space && (
          <div className="flex shrink-0 flex-col gap-px">
            <SettingsSearch />
            <SettingsSections row />
          </div>
        )}
        {/* Its own width decides whether a row's explanation has room beside the page (@3xl/page). relative: its hidden inputs
            (sr-only) count in its own scroll, else the page scrolled too and cut the title. */}
        <div ref={content} onPointerOver={(e) => explainRowAt(e.target)} onFocus={(e) => explainRowAt(e.target)} className="@container/page relative -mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-8 phone:mx-0 phone:flex-none phone:overflow-visible phone:px-0">
          {GROUPED.has(page) && (
            <PageOf.Provider value={page}>
              <div className="flex gap-10">
                {/* A container again: the rows lay themselves out on the room they have left (@max-lg). */}
                <div data-settings-page className={`@container flex min-w-0 flex-1 flex-col gap-7 ${page === 'appearance' ? '' : 'max-w-190'}`}>
                  {/* Over the folded groups at the page's foot (styles.css shows it when there is one). */}
                  <h2 data-fold-head className="hidden pt-2 text-base font-semibold" style={{ order: 999 }}>
                    {tr('Advanced')}
                  </h2>
                  <GeneralSection />
                  <PlaybackSection />
                  <Appearance />
                </div>
                {/* What the row pointed at does, always in the same place. For the eyes: a screen reader has it in the row. */}
                <aside aria-hidden ref={holdBox} className="sticky top-0 hidden w-72 shrink-0 self-start pt-7 @3xl/page:block" />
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
    </>
  )
}
