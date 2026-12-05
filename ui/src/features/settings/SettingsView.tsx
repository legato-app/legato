import { ShortcutsSection } from './ShortcutsSection'
import { ArrowsClockwise, Database, Devices, Fingerprint, GearSix, SquaresFour, Info, Keyboard, MagnifyingGlass, PaintBrush, Plugs, ShieldCheck, SpeakerHigh } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { useStore, type SettingsSection } from '../../app/store'
import { DJ_FRESH, DJ_GAPS, type Alarm } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, Toggle } from '../../shared/ui/controls'
import { PageHeader } from '../../shared/ui/PageHeader'
import { curveLabels } from '../player/fade'
import { SourcesView } from '../sources/SourcesView'
import { SyncSection } from '../syncmode/SyncSection'
import { OverlayPanel, RemotePanel } from '../remote/RemotePanel'
import { AboutSection } from './AboutSection'
import { FadeEditor } from './FadeEditor'
import { FadeScene } from './previews'
import { searchSettings, shownHere, type SettingEntry } from './search'
import { CATEGORIES, categoryOf, type Category } from './catalog'
import { locale, msg, tr } from '../../shared/i18n/i18n'
import { nextAlarm } from '../player/alarmTime'
import { useDesktopSupport } from '../../shared/desktopSupport'
import { phoneApp } from '../../shared/platform'
import { canKeepAwake } from '../../shared/awake'
import { DESKTOP_ONLY_SECTIONS } from './desktopOnly'
import { isCutSection, offered } from '../../shared/liteCuts'
import { PageOf, Group, Row } from './SettingsRows'
import { ShieldSection } from './ShieldSection'
import { PrivacySection } from './PrivacySection'
import { SoundGroup } from './SoundGroup'
import { GeneralSection } from './GeneralSection'
import { Appearance } from './AppearanceSection'

const ICONS: Record<Category, ReactNode> = {
  general: <GearSix size={15} />,
  playback: <SpeakerHigh size={15} />,
  appearance: <PaintBrush size={15} />,
  features: <SquaresFour size={15} />,
  devices: <Devices size={15} />,
  library: <Database size={15} />,
  sources: <Plugs size={15} />,
  sync: <ArrowsClockwise size={15} />,
  shield: <ShieldCheck size={15} />,
  privacy: <Fingerprint size={15} />,
  shortcuts: <Keyboard size={15} />,
  about: <Info size={15} />,
}
const sections = CATEGORIES.map((c) => ({ ...c, icon: ICONS[c.id] }))

/** Pages drawn from groups (the catalog places them); the others are their own component. */
const GROUPED: ReadonlySet<Category> = new Set(['general', 'playback', 'appearance', 'features', 'devices', 'library'])

const freshLabels: Record<number, string> = { 0: msg('No wait'), 1: msg('A day'), 7: msg('A week'), 30: msg('A month') }
const gapLabels: Record<number, string> = { 0: msg('Any time'), 3: msg('After 3 songs'), 10: msg('After 10 songs') }

/** Monday first; 0 = Sunday, as Date.getDay(). */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

function AlarmGroup() {
  const { settings: s, update } = useSettings()
  const playlists = useStore((st) => st.playlists)
  const a = s.alarm
  const set = (p: Partial<Alarm>) => update({ alarm: { ...a, ...p } })
  // 1 November 2026 was a Sunday: + d is that weekday.
  const day = (d: number, weekday: 'short' | 'long') => new Intl.DateTimeFormat(locale(), { weekday }).format(new Date(2026, 10, 1 + d))
  const next = nextAlarm(Date.now(), a)
  const when = next === null ? undefined : new Intl.DateTimeFormat(locale(), { weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(next)
  const field = 'rounded-md border border-line bg-bg px-2 py-1.5 text-[0.8125rem]'
  return (
    <Group title={msg('Alarm')} hint={when && tr('Next: {when}', { when })}>
      <div className="rounded-xl border border-line bg-raised">
        <Row setting="alarm" label={msg('Alarm')} sub={tr('Wakes you up with music. Legato must be running: closed to the notification area is fine, but a PC asleep doesn’t wake for it')}>
          <Toggle label={tr('Alarm')} checked={a.on} onChange={(on) => set({ on })} />
        </Row>
        {a.on && (
          <>
            <Row label={msg('Alarm time')}>
              <input type="time" aria-label={tr('Alarm time')} value={a.time} onChange={(e) => e.target.value && set({ time: e.target.value })} className={field} />
            </Row>
            <Row label={msg('Alarm days')} sub={a.days.length ? undefined : tr('No day picked: it won’t ring')}>
              <div role="group" aria-label={tr('Alarm days')} className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-full border border-line p-[3px]">
                {WEEK.map((d) => {
                  const on = a.days.includes(d)
                  return (
                    <button key={d} type="button" aria-pressed={on} title={day(d, 'long')} onClick={() => set({ days: on ? a.days.filter((x) => x !== d) : [...a.days, d].sort((x, y) => x - y) })} className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${on ? 'bg-ink text-bg' : 'text-ink-2 hover:text-ink'}`}>
                      {day(d, 'short')}
                    </button>
                  )
                })}
              </div>
            </Row>
            <Row label={msg('Alarm music')} sub={tr('A playlist from its first song, or all your songs shuffled')}>
              <select aria-label={tr('Alarm music')} value={a.playlist ?? ''} onChange={(e) => set({ playlist: e.target.value ? Number(e.target.value) : null })} className={`${field} max-w-56`}>
                <option value="">{tr('All your songs, shuffled')}</option>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={msg('Alarm fade-in')} sub={a.fadeMin ? tr('From silence to your volume over {n} min', { n: a.fadeMin }) : tr('Off: at your volume at once')}>
              <input type="range" aria-label={tr('Alarm fade-in')} min={0} max={15} step={1} value={a.fadeMin} onChange={(e) => set({ fadeMin: +e.target.value })} className="bar w-40" style={{ backgroundImage: `linear-gradient(to right, var(--ink) ${(a.fadeMin / 15) * 100}%, var(--line) 0)` }} />
            </Row>
          </>
        )}
      </div>
    </Group>
  )
}

function PlaybackSection() {
  const { settings: s, update } = useSettings()
  return (
    <div className="contents">
      <Group title={msg('Fades')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row label={msg('Fade between songs')} preview={!s.fade.advanced && <FadeScene crossfade={s.crossfade} />} sub={s.fade.advanced ? tr('Advanced: {out} s out ({outCurve}), {in} s in ({inCurve})', { out: s.fade.out, outCurve: tr(curveLabels[s.fade.outCurve]), in: s.fade.in, inCurve: tr(curveLabels[s.fade.inCurve]) }) : s.crossfade ? tr('{n} s fade out, then in, when a song ends on its own', { n: s.crossfade }) : tr('No fade')}>
            {!s.fade.advanced && (
              <input type="range" aria-label={tr('Fade between songs')} min={0} max={12} step={1} value={s.crossfade} onChange={(e) => update({ crossfade: +e.target.value })} className="bar w-40" style={{ backgroundImage: `linear-gradient(to right, var(--ink) ${(s.crossfade / 12) * 100}%, var(--line) 0)` }} />
            )}
          </Row>
          <Row label={msg('Advanced fade')} sub={s.fade.advanced ? tr('Your own lengths and shapes, below') : tr('Off: {fade}', { fade: s.crossfade ? tr('{n} s each way, S-curve', { n: s.crossfade }) : tr('no fade') })}>
            <Toggle label={tr('Advanced fade')} checked={s.fade.advanced} onChange={(advanced) => update({ fade: { ...s.fade, advanced } })} />
          </Row>
          <Row setting="gaplessAlbums" label={msg('No fade within an album')} sub={tr('Songs of one album that follow each other play on without a fade: a live or continuous album never dips')} toggle />
          <Row setting="earlyEnds" label={msg('Early endings')} sub={tr('YouTube videos whose song ends early (silence, an end screen): the fade and the next song start where the song ends. Learned as they play')} toggle />
          <Row setting="skipSilence" label={msg('Skip silence')} sub={tr('Songs start on the music and end where it ends, when they open or close with more than a moment of silence. Off by default: some silences are meant (hidden tracks, gapless albums)')} toggle />
          <Row setting="skipNonMusic" label={msg('Skip non-music parts')} sub={tr('Intros, skits and talking in music videos are skipped, from SponsorBlock’s community marks. For each YouTube video, 4 characters of its id’s hash go to sponsor.ajay.app, never the id. Off by default')} toggle />
        </div>
        {s.fade.advanced && offered('crossfade') && <FadeEditor />}
      </Group>
      <Group title={msg('Clicks')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row label={msg('Play with')} sub={tr('On a track row')}>
            <Segmented label={tr('Play with')} value={s.clickToPlay} onChange={(clickToPlay) => update({ clickToPlay })} options={[{ value: 'single', label: tr('One click') }, { value: 'double', label: tr('Double-click') }]} />
          </Row>
          <Row setting="sweetFades" label={msg('Sweet fades')} sub={tr('Sets each fade between two songs from their tempos: whole beats when they match, short when they clash')} toggle />
        </div>
      </Group>
      <Group title={msg('Up next')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="smartShuffle" label={msg('Smart shuffle')} sub={tr('Shuffle spreads each artist through the queue and plays the songs you heard in the last day after the others')} toggle />
          <Row setting="similarVariety" label={msg('Variety')} sub={tr('Up next and Shuffle stray further from your usual songs, and so do mixes made from a song')}>
            <Segmented label={tr('Variety')} value={s.similarVariety} onChange={(similarVariety) => update({ similarVariety })} options={[{ value: 'alike', label: tr('Alike') }, { value: 'balanced', label: tr('Balanced') }, { value: 'adventurous', label: tr('Adventurous') }]} />
          </Row>
          <Row setting="skipLong" label={msg('Skip long songs')} sub={s.skipLong ? tr('Songs over {n} min are skipped as the queue moves on', { n: s.skipLong }) : tr('Off')}>
            <input type="range" aria-label={tr('Skip long songs')} min={0} max={60} step={1} value={s.skipLong} onChange={(e) => update({ skipLong: +e.target.value })} className="bar w-40" style={{ backgroundImage: `linear-gradient(to right, var(--ink) ${(s.skipLong / 60) * 100}%, var(--line) 0)` }} />
          </Row>
        </div>
      </Group>
      <Group title={msg('Volume and output')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="eqPerDevice" label={msg('Equalizer per output device')} sub={tr('Adds Equalizer for this output to the player\'s menu: one preset per output device, applied while it is in use (remembered on this PC)')} toggle />
          <Row setting="volumePerSource" label={msg('Volume per source')} sub={tr('Each source remembers the volume you last set on it: files and YouTube need no turn of the knob when the queue switches source')} toggle />
          <Row setting="volumePerDevice" label={msg('Volume per output device')} sub={tr('Each output device picked in the player menu remembers the volume you last set on it and gets it back when you switch to it')} toggle />
        </div>
      </Group>
      <Group title={msg('Song details')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="translateLyrics" label={msg('Translate lyrics')} sub={tr('Adds Translate… under the lyrics: after you agree each time, the words are sent to MyMemory, a public translation service')} toggle />
          <Row setting="tempoScan" label={msg('Estimate tempo')} sub={tr('For local songs with no tempo or key in their tags: a few files at a time, in the background, from their first seconds; fills the BPM and Key columns, never over a tag; nothing leaves the PC')} toggle />
        </div>
      </Group>
      <Group title={msg('Casting and pairing')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="castSpeakers" label={msg('Cast to speakers')} sub={tr('Adds Cast to speakers… to the player\'s menu: speakers and TVs on your local network (DLNA / UPnP) play your own files, which this PC hands them over the network; nothing leaves your network')} toggle />
          <Row setting="webcamScan" label={msg('Scan QR codes with the webcam')} sub={tr('Adds a Scan with the webcam button to Add a device and Listening rooms. The camera is asked for only when you press it; nothing is recorded and no picture leaves this PC.')} toggle />
        </div>
      </Group>
      <Group title={msg('Auto-DJ')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="blockedArtists" label={msg('Artists never played')} sub={tr('Radio, mixes and autoplay pass over them; add one from an artist’s right-click menu. A song you pick still plays')}>
            {s.blockedArtists.length ? (
              <ul className="flex flex-col gap-1.5">
                {s.blockedArtists.map((name) => (
                  <li key={name} className="flex items-center justify-between gap-3 text-[0.8125rem]">
                    <span className="truncate">{name}</span>
                    <Button variant="ghost" onClick={() => update({ blockedArtists: s.blockedArtists.filter((other) => other !== name) })}>
                      {tr('Allow again')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-xs text-ink-3">{tr('None')}</span>
            )}
          </Row>
          <Row setting="djFresh" label={msg('Songs heard lately')} sub={tr('A song heard within this time waits until the others have played')}>
            <Segmented label={tr('Songs heard lately')} value={String(s.djFresh)} onChange={(v) => update({ djFresh: +v })} options={DJ_FRESH.map((d) => ({ value: String(d), label: tr(freshLabels[d]) }))} />
          </Row>
          <Row setting="djRated" label={msg('Your ratings count')} sub={tr('Five stars come up four times as often as an unrated song, one star a quarter as often; artists in your Liked Music, twice as often')} toggle />
          <Row setting="djGap" label={msg('Same artist again')} sub={tr('An artist waits this many songs before playing again, unless no one else is left')}>
            <Segmented label={tr('Same artist again')} value={String(s.djGap)} onChange={(v) => update({ djGap: +v })} options={DJ_GAPS.map((n) => ({ value: String(n), label: tr(gapLabels[n]) }))} />
          </Row>
        </div>
      </Group>
      <AlarmGroup />
      <Group title={msg('Headphones and calls')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="pauseOnUnplug" label={msg('Pause when headphones disconnect')} sub={tr('Headphones unplugged, a Bluetooth headset or speaker turned off: the music pauses instead of going on through the speakers')} toggle />
          <Row setting="pauseOnCall" label={msg('Pause during calls')} sub={tr('A Teams or Skype call starts: the music pauses, and plays on when the call ends. Off: Windows lowers it, as set in its sound settings')} toggle />
        </div>
      </Group>
      {canKeepAwake() && (
        <Group title={msg('Screen')}>
          <div className="rounded-xl border border-line bg-raised">
            <Row setting="keepScreenOn" label={msg('Keep the screen on')} sub={tr('While a song plays and Legato is shown, the screen doesn’t turn off or lock on its own')} toggle />
          </div>
        </Group>
      )}
      <Group title={msg('Phone remote')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="phoneRemote" label={msg('Phone remote')} sub={tr('Play, pause, skip and see what’s next from a phone on the same network. The page comes from this PC: nothing goes through the internet. Off by default')} toggle />
          {s.phoneRemote && <RemotePanel />}
        </div>
      </Group>
      <Group title={msg('Streaming overlay')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="streamOverlay" label={msg('Streaming overlay')} sub={tr('The song playing, its cover and progress on a page for OBS or another streaming app on this PC. This PC only. Off by default')} toggle />
          {s.streamOverlay && (
            <Row setting="visualizerOverlay" label={msg('Visualizer on the overlay')} sub={tr('Bars under the song that move with the music, measured only while OBS shows the page')} toggle />
          )}
          {s.streamOverlay && <OverlayPanel />}
        </div>
      </Group>
      <SoundGroup />
      <Group title={msg('YouTube videos')}>
        <div className="rounded-xl border border-line bg-raised">
          <Row setting="subtitles" label={msg('Subtitles on videos')} sub={tr('Off: hidden even when your Google account shows them')} toggle />
          <Row setting="youtubeControls" label={msg('YouTube controls on the video')} sub={tr("YouTube's own title, buttons and hover menu on the video. From the next track.")} toggle />
          <Row setting="youtubeChapters" label={msg('Chapters of long YouTube videos')} sub={tr('Asks YouTube for the chapters of a long video that plays (its own markers, or the times in its description) and adds Chapters to the player\'s menu')} toggle />
        </div>
      </Group>
    </div>
  )
}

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
      {/* Narrow (small window, or the connect wizard beside it): sections in rows above the page, not a squeezed column.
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
          {page === 'shield' && <ShieldSection />}
          {page === 'privacy' && <PrivacySection />}
          {page === 'shortcuts' && <ShortcutsSection />}
          {page === 'about' && <AboutSection />}
        </div>
      </div>
      </div>
    </>
  )
}
