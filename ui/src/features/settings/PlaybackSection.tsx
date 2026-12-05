import { useSettings } from '../../app/settings'
import { DJ_FRESH, DJ_GAPS } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, Toggle } from '../../shared/ui/controls'
import { curveLabels } from '../player/fade'
import { OverlayPanel, RemotePanel } from '../remote/RemotePanel'
import { FadeEditor } from './FadeEditor'
import { FadeScene } from './previews'
import { msg, tr } from '../../shared/i18n/i18n'
import { canKeepAwake } from '../../shared/awake'
import { offered } from '../../shared/liteCuts'
import { Group, Row } from './SettingsRows'
import { SoundGroup } from './SoundGroup'
import { AlarmGroup } from './AlarmGroup'

const freshLabels: Record<number, string> = { 0: msg('No wait'), 1: msg('A day'), 7: msg('A week'), 30: msg('A month') }
const gapLabels: Record<number, string> = { 0: msg('Any time'), 3: msg('After 3 songs'), 10: msg('After 10 songs') }

export function PlaybackSection() {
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
