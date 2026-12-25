import { ArrowCounterClockwise, CaretDown, Check, Plus } from '@phosphor-icons/react'
import { lazy, Suspense, useContext, useState } from 'react'
import { useSettings } from '../../app/settings'
import { NAV_LABEL, withHidden } from '../sidebar/navHidden'
import { ACCENTS, COLUMNS, NAV_ITEMS, DEFAULTS, type Column, type Settings } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, barFill } from '../../shared/ui/controls'
import { usePlayer } from '../player/store'
import { ThemeStudio } from './ThemeStudio'
import { ThemeCodeStatus } from './ThemeCodeStatus'
import { themeCodeHere } from './themeCode'
import { BrowserScene, CountsScene, CoverShapes, DensityScene, ListCoversScene, MiniPlayerScene, MixCoverScene, MotionScene, NowPlayingScene, ProgressScene, SleepButtonScene, SourceIconScene, TunerScene, VolumeScene } from './previews'
import { msg, tr } from '../../shared/i18n/i18n'
import { linuxApp, phoneApp } from '../../shared/platform'
import { usePhone } from '../../shared/phone'
import { startArranging } from '../../app/arrangeDraft'
import { ask } from '../../shared/ui/Ask'
import { offered } from '../../shared/liteCuts'
import { groupDef } from './catalog'
import { Group, PageOf, Row } from './SettingsRows'

/** Applied on "Apply" only: zooming while dragging moves the slider under the pointer. */
function InterfaceSize() {
  const { settings: s, update } = useSettings()
  const [draft, setDraft] = useState<number | null>(null)
  const v = draft ?? s.zoom
  const apply = () => {
    update({ zoom: v })
    setDraft(null)
  }
  return (
    <Group title={msg('Interface size')} hint={`${v}%`}>
      <div className="flex h-8 items-center gap-3">
        <input type="range" aria-label={tr('Interface size')} min={90} max={125} step={5} value={v} onChange={(e) => setDraft(+e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} className="bar w-60" style={barFill(((v - 90) / 35) * 100)} />
        {draft !== null && draft !== s.zoom && (
          <>
            <Button onClick={apply}>{tr('Apply {n}%', { n: v })}</Button>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              {tr('Cancel')}
            </Button>
          </>
        )}
      </div>
    </Group>
  )
}

const fonts: { value: Settings['font']; label: string }[] = [
  { value: 'theme', label: msg('Theme') },
  { value: 'modern', label: msg('Modern') },
  { value: 'hifi', label: msg('Hi-Fi') },
  // Segoe UI: off Windows, the system's own font.
  { value: 'neutral', label: phoneApp || linuxApp ? msg('System') : msg('Windows') },
]

// The menus' customising screen: loaded when opened (the table of items stays out of the launch).
const MenuCustomize = lazy(() => import('./MenuCustomize'))

export function Appearance() {
  const [menus, setMenus] = useState(false)
  const page = useContext(PageOf)
  const narrow = usePhone()
  const { settings: s, update, current } = useSettings()
  const playing = usePlayer((p) => !!p.now)
  const col = (c: Column) => (s.columns.includes(c) ? s.columns.filter((x) => x !== c) : COLUMNS.filter((x) => x === c || s.columns.includes(x)))
  const labels: Record<Column, string> = { album: msg('Album'), year: msg('Year'), genre: msg('Genre'), bpm: msg('BPM'), key: msg('Key'), sources: msg('Sources'), plays: msg('Plays'), rating: msg('Rating'), added: msg('Date added'), duration: msg('Duration') }
  const reset: Partial<Settings> = { accent: DEFAULTS.accent, covers: DEFAULTS.covers, density: DEFAULTS.density, zoom: DEFAULTS.zoom, readout: DEFAULTS.readout, sleepButton: DEFAULTS.sleepButton, glow: DEFAULTS.glow, volume: DEFAULTS.volume, tuner: DEFAULTS.tuner, columns: DEFAULTS.columns, tint: DEFAULTS.tint, immersive: DEFAULTS.immersive, miniPlayer: DEFAULTS.miniPlayer, font: DEFAULTS.font, motion: DEFAULTS.motion, sidebarCounts: DEFAULTS.sidebarCounts, listCovers: DEFAULTS.listCovers, columnBrowser: DEFAULTS.columnBrowser, stage: DEFAULTS.stage, miniSpot: DEFAULTS.miniSpot, miniPlace: DEFAULTS.miniPlace, textSize: DEFAULTS.textSize, themeLayouts: DEFAULTS.themeLayouts, themeCode: DEFAULTS.themeCode, hiddenParts: DEFAULTS.hiddenParts }
  return (
    <div className="contents">
      <Group title={msg('Theme')} bare>
      <ThemeStudio />
      {/* The phone keeps its own arrangement (its row is desktop only): no empty box. */}
      {!phoneApp && (
        <div className="rounded-xl border border-line bg-raised">
          {/* A window as narrow as a phone's draws the phone's arrangement: nothing to arrange. */}
          {!narrow && (
            <Row label={msg('Arrange the app')} sub={tr('Move and hide the parts of the app, saved into a theme of your own')}>
              <Button variant="ghost" onClick={startArranging}>
                {tr('Arrange…')}
              </Button>
            </Row>
          )}
          <Row setting="themeLayouts" label={msg('Let themes arrange the app')} sub={tr('A theme may move or hide the sidebar, the side panel and the player bar. Off, only its colors and CSS apply. This setting applies to every synced PC')} toggle />
          <Row setting="themeCode" label={msg('Let themes run code')} sub={linuxApp ? tr('A theme may bring code that changes how the app looks, run only once you allow it on this PC') : tr('A theme may bring code that changes how the app looks, run only once you allow it on this PC. Hold Shift as Legato starts to run none')} toggle />
          {themeCodeHere && <ThemeCodeStatus />}
        </div>
      )}
      </Group>
      {/* Only Windows gives an accent to read: no Windows chip on the phone, and one synced from a PC shows the theme's. */}
      <Group title={msg('Accent color')} hint={s.accent === 'system' && !phoneApp && offered('systemAccent') ? tr('from Windows') : s.accent === 'cover' ? tr('from the cover') : s.accent && s.accent !== 'system' ? s.accent : tr('from theme')}>
        <div className="flex flex-wrap items-center gap-2">
          {([['system', 'Windows'], [null, msg('Theme')], ['cover', msg('Cover')]] as const).filter(([value]) => value !== 'system' || (!phoneApp && offered('systemAccent'))).map(([value, label]) => (
            <Button key={label} variant={s.accent === value ? 'primary' : 'ghost'} onClick={() => update({ accent: value })} aria-pressed={s.accent === value} className="px-3! py-1! text-xs!">
              {tr(label)}
            </Button>
          ))}
          {ACCENTS.map((c) => (
            <button key={c} aria-label={tr('Accent {color}', { color: c })} aria-pressed={s.accent === c} onClick={() => update({ accent: c })} className={`grid size-8.5 place-items-center rounded-full ${s.accent === c ? 'border-2 border-ink' : ''}`}>
              <span className="size-6 rounded-full" style={{ background: c }} />
            </button>
          ))}
          <label className="grid size-8.5 cursor-pointer place-items-center rounded-full border border-dashed border-ink-3" title={tr('Any color')}>
            <Plus size={12} />
            <input type="color" className="sr-only" value={current().accent.toLowerCase()} onChange={(e) => update({ accent: e.target.value })} />
          </label>
        </div>
      </Group>
      <Group title={msg('Font')} hint={s.font === 'theme' ? tr('theme: {font}', { font: current().font }) : undefined}>
        <Segmented label={tr('Font')} value={s.font} onChange={(font) => update({ font })} options={fonts.map((f) => ({ ...f, label: tr(f.label) }))} />
      </Group>
      {/* A narrow pane stacks them: side by side, their choices were cut. Its own rank among the groups (without one it came
          first), and no empty box on the pages that draw neither. */}
      <div style={{ order: groupDef('Covers')?.index }} className="grid grid-cols-2 gap-6 empty:hidden @max-lg:grid-cols-1">
        <Group title={msg('Covers')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented label={tr('Cover shape')} value={s.covers} onChange={(covers) => update({ covers })} options={[{ value: 'net', label: tr('Sharp') }, { value: 'rounded', label: tr('Rounded') }, { value: 'vinyl', label: tr('Vinyl') }]} />
            <CoverShapes covers={s.covers} />
          </div>
        </Group>
        <Group title={msg('List density')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented label={tr('Density')} value={s.density} onChange={(density) => update({ density })} options={[{ value: 'compact', label: tr('Compact') }, { value: 'comfort', label: tr('Comfortable') }, { value: 'airy', label: tr('Airy') }]} />
            <DensityScene density={s.density} />
          </div>
        </Group>
      </div>
      <Group title={msg('Text size')}>
        <Segmented
          label={tr('Text size')}
          value={s.textSize}
          onChange={(textSize) => update({ textSize })}
          options={[
            { value: 'compact', label: tr('Compact') },
            { value: 'normal', label: tr('Normal') },
            { value: 'large', label: tr('Large') },
          ]}
        />
      </Group>
      <InterfaceSize />
      <Group title={msg('Player')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="glow" label={msg('Glow')} sub={tr('A soft light around what plays: the play button, the playing song, the played part, the sung line and the cover. Strongest in dark themes')}>
            <Segmented label={tr('Glow')} value={s.glow} onChange={(glow) => update({ glow })} options={[{ value: 'off', label: tr('Off') }, { value: 'soft', label: tr('Soft') }, { value: 'strong', label: tr('Strong') }]} />
          </Row>
          <Row setting="immersive" label={msg('Immersive player')} preview={<NowPlayingScene s={s} />} toggle />
          <Row setting="tint" label={msg('Cover tint')} sub={tr('Now Playing takes a flat color from the cover (when immersive is off)')} preview={<NowPlayingScene s={{ ...s, immersive: false }} />} toggle />
          <Row setting="appTint" label={msg('Whole app in the cover’s color')} sub={tr('While a song plays, every page takes a soft color from its cover. Text stays readable')} toggle />
          <Row setting="miniPlayer" label={msg('Mini player')} sub={tr('For every source. Off, a YouTube video plays out of sight; Now Playing shows it.')} preview={<MiniPlayerScene miniPlayer={s.miniPlayer} />} toggle />
          <Row label={msg('Mini player place')}>
            <Segmented
              label={tr('Mini player place')}
              value={s.miniPlace}
              onChange={(miniPlace) => update({ miniPlace })}
              options={[
                { value: 'panel', label: tr('In the right panel') },
                { value: 'float', label: tr('Floating') },
              ]}
            />
          </Row>
          <Row setting="progressStyle" label={msg('Progress bar')} sub={tr('The played part of the seek bar: a line, a wave that moves while the song plays, or the song’s own shape (your files; others show the wave)')} preview={<ProgressScene progressStyle={s.progressStyle} />}>
            <Segmented
              label={tr('Progress bar')}
              value={s.progressStyle}
              onChange={(progressStyle) => update({ progressStyle })}
              options={[
                { value: 'line', label: tr('Straight') },
                { value: 'wave', label: tr('Wavy') },
                { value: 'shape', label: tr('Song’s shape') },
              ]}
            />
          </Row>
          <Row setting="coverClock" label={msg('Clock on the cover display')} sub={tr('The cover display (Now Playing, beside Karaoke) shows the time and the day in a corner, for a second screen')} toggle />
          {!phoneApp && (
            <Row setting="hiddenParts" label={msg('Hidden parts')} sub={tr('Right-click a part of Now Playing to hide it')}>
              <Button variant="ghost" disabled={!s.hiddenParts.length} onClick={() => update({ hiddenParts: [] })}>
                {tr('Show hidden parts')}
              </Button>
            </Row>
          )}
        </div>
      </Group>
      <Group title={msg('Immersive player')}>
        <div className="rounded-xl border border-line bg-raised">
          {/* A narrow pane puts the words under the picture: beside it, they went off the screen. */}
          <div className="flex items-center gap-5 border-b border-line-soft p-4 @max-lg:flex-col @max-lg:items-stretch @max-lg:gap-3">
            <NowPlayingScene s={{ ...s, immersive: true }} big />
            <p className="max-w-48 text-xs text-ink-2 @max-lg:max-w-none">
              {s.immersive ? tr('Live preview: move the sliders and watch the background change.') : tr('Immersive player is off (Player › General): this is how it would look.')}
              {playing ? '' : ` ${tr('Play a song to see it with its own cover.')}`}
            </p>
          </div>
          <Row label={msg('Background blur')} sub={s.backdropBlur ? `${s.backdropBlur} px` : tr('No blur')}>
            <Slider label={tr('Background blur')} value={s.backdropBlur} max={80} onChange={(backdropBlur) => update({ backdropBlur })} />
          </Row>
          <Row label={msg('Background dimming')} sub={tr('{n} %: veil in the theme’s color, keeps text readable', { n: s.backdropDim })}>
            <Slider label={tr('Background dimming')} value={s.backdropDim} max={80} onChange={(backdropDim) => update({ backdropDim })} />
          </Row>
          <Row setting="backdropMotion" label={msg('Background motion')} toggle />
          <Row setting="backdropFlow" label={msg('Flowing background')} toggle />
          <Row setting="homeFlow" label={msg('Flowing background behind Home')} sub={tr('The same flowing colours from the playing song’s cover, behind Home. Off by default; it needs Animations on')} toggle />
        </div>
      </Group>
      {/* Folded away like the hi-fi's own extras; a search result inside opens it (SettingsView). */}
      <Group title={msg('Hi-Fi extras')}>
        <details className="group/hifi rounded-xl border border-line bg-raised">
          <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 text-xs text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
            <span className="flex-1">{tr('The source icon, the sleep timer’s moon, the volume knob and the tuner scale')}</span>
            <CaretDown size={14} className="shrink-0 transition-transform group-open/hifi:rotate-180" />
          </summary>
          <div className="border-t border-line-soft">
            <Row setting="readout" label={msg('Source icon')} preview={<SourceIconScene readout={s.readout} />} toggle />
            <Row setting="sleepButton" label={msg('Sleep timer button')} sub={tr('Moon next to the volume (the timer stays in the player’s menu)')} preview={<SleepButtonScene sleepButton={s.sleepButton} />} toggle />
            <Row setting="volume" label={msg('Volume control')} preview={<VolumeScene volume={s.volume} />}>
              <Segmented label={tr('Volume control')} value={s.volume} onChange={(volume) => update({ volume })} options={[{ value: 'knob', label: tr('Knob') }, { value: 'bar', label: tr('Bar') }]} />
            </Row>
            <Row setting="tuner" label={msg('Tuner scale')} sub={tr('Tuner-style progress bar in full screen')} preview={<TunerScene tuner={s.tuner} />} toggle />
          </div>
        </details>
      </Group>
      <Group title={msg('Lists and navigation')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="listCovers" label={msg('Covers in lists')} preview={<ListCoversScene listCovers={s.listCovers} />} toggle />
          <Row setting="columnBrowser" label={msg('Column browser')} sub={tr('Artists and albums in two panes above Songs: pick one, the list shows its songs')} preview={<BrowserScene columnBrowser={s.columnBrowser} />} toggle />
          <Row setting="hideExplicit" label={msg('Hide explicit songs')} sub={tr('Songs marked explicit by YouTube Music, a Spotify export or an Apple Music album are hidden everywhere (lists, albums, artists, search, mixes, radios), with a count and a way to show one again. Songs already in your library are marked at their next sync')} toggle />
          <Row setting="releaseCovers" label={msg('Covers for new releases')} sub={tr('Home’s New from your artists shows each release’s cover from Cover Art Archive (coverartarchive.org, then archive.org). Off by default: those hosts then see which releases you look at')} toggle />
          <Row setting="hiddenNav" label={msg('Sidebar entries')} sub={tr('Untick what you don’t use. A hidden page is still there: search, links and shortcuts open it')}>
            <div className="flex flex-wrap gap-x-4 gap-y-2 @lg:max-w-2/3">
              {NAV_ITEMS.map((n) => (
                <label key={n} className="flex items-center gap-2 text-[0.8125rem]">
                  <input type="checkbox" className="size-3.5 accent-ink" checked={!s.hiddenNav.includes(n)} onChange={(e) => update({ hiddenNav: withHidden(s.hiddenNav, n, !e.target.checked) })} />
                  {tr(NAV_LABEL[n])}
                </label>
              ))}
            </div>
          </Row>
          <Row setting="sidebarCounts" label={msg('Counts in the sidebar')} preview={<CountsScene sidebarCounts={s.sidebarCounts} />} toggle />
          <Row setting="motion" label={msg('Animations')} sub={tr('Pages, menus, Now Playing and covers move a little. Off: nothing moves')} preview={<MotionScene motion={s.motion} />} toggle />
          <Row setting="menuLayout" label={msg('Right-click menus')} sub={tr('How much a right-click menu shows. Standard puts the rare items under More…; Full detail shows everything.')}>
            {/* One above the other: side by side they left the row's words no room. */}
            <div className="flex max-w-full flex-col items-end gap-1.5 @max-lg:items-start">
              <Segmented
                label={tr('Right-click menus')}
                value={s.menuLayout.preset}
                onChange={(preset) => update({ menuLayout: { ...s.menuLayout, preset } })}
                options={[
                  { value: 'essentials', label: tr('Essentials') },
                  { value: 'standard', label: tr('Standard') },
                  { value: 'full', label: tr('Full detail') },
                ]}
              />
              <Button variant="ghost" onClick={() => setMenus(true)}>
                {tr('Customize menus…')}
              </Button>
            </div>
            {menus && (
              <Suspense fallback={null}>
                <MenuCustomize onClose={() => setMenus(false)} />
              </Suspense>
            )}
          </Row>
        </div>
      </Group>
      <Group title={msg('Mixes')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="mixCovers" label={msg('Mix covers')} sub={tr("A different look from one mix to the next, four of its song covers like playlists, the first one, or the plain numbered tile")} preview={<MixCoverScene mixCovers={s.mixCovers} />}>
            <Segmented
              label={tr('Mix covers')}
              value={s.mixCovers}
              onChange={(mixCovers) => update({ mixCovers })}
              options={[
                { value: 'varied', label: tr('Varied') },
                { value: 'grid', label: tr('Grid of 4') },
                { value: 'single', label: tr('Single') },
                { value: 'template', label: tr('Template') },
              ]}
            />
          </Row>
        </div>
      </Group>
      <Group title={msg('List columns')}>
        <div className="flex flex-wrap gap-1.5">
          {COLUMNS.map((c) => {
            const on = s.columns.includes(c)
            return (
              <Button key={c} variant={on ? 'primary' : 'ghost'} aria-pressed={on} onClick={() => update({ columns: col(c) })} className="px-3! py-1! text-xs!">
                {on ? <Check size={12} /> : <Plus size={12} />} {tr(labels[c])}
              </Button>
            )
          })}
        </div>
      </Group>
      {/* The page's last line, after the folded groups. */}
      {page === 'appearance' && (
        <div style={{ order: 2000 }} className="flex justify-end">
          <Button variant="ghost" onClick={async () => (await ask({ title: tr('Reset appearance?'), body: tr('Every setting on this page goes back to its default, except the theme and the language.'), ok: tr('Reset') })) && update(reset)}>
            <ArrowCounterClockwise size={14} /> {tr('Reset appearance')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Plain 0..max slider in the settings style. */
function Slider({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  return <input type="range" aria-label={label} min={0} max={max} step={1} value={value} onChange={(e) => onChange(+e.target.value)} className="bar w-40" style={barFill((value / max) * 100)} />
}
