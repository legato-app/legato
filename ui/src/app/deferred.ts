import { api } from '../shared/api'
import { reportError } from '../shared/diag'
import { preloadPages } from './pages'
import { useSettings } from './settings'
import { useStore } from './store'
import { isCutStarter } from '../shared/liteCuts'
import { phoneApp } from '../shared/platform'
import { normalisation } from '../shared/theme/normalisation'

/**
 * What waits for the first screen (Rust side: src-tauri/src/deferred.rs): the updates' notice and install, Last.fm, ListenBrainz, your music server's plays, Sync Mode's
 * messages, plugins, YouTube Music's 15-minute sync, the phone remote, a phone's songs scanned again, sliders left alone by a swipe, the local files' loudness measured, the local files' lyrics read once, the offline copies' list, the taskbar's Jump List, the songs' search forms, the alarm, listening rooms, then the other pages preloaded when idle. Loaded now, not at launch. Their listeners are in before the ready signal, so a plugin that starts
 * right after it misses no call. The signal goes whatever happens here: a broken module must not hold the update rounds
 * (Rust also starts them after a few seconds). None of these modules may be imported by what draws the first screen, or it
 * waits for nothing (`deferred.test.ts`): what the shell reads of one lives in a file of its own (`loopPoints.ts`). Returns cleanup.
 */
export function startDeferred(): () => void {
  const offs: Array<() => void> = []
  let dead = false
  // Each module on its own: one chunk that fails to load or start leaves the others running. Reported, not silent.
  const starts: Array<[string, () => Promise<() => void>]> = [
    ['Updates', () => import('../features/update/updates').then((m) => m.startUpdates())],
    ['Last.fm', () => import('../features/sources/lastfm').then((m) => m.startLastfm())],
    ['ListenBrainz', () => import('../features/sources/listenbrainz').then((m) => m.startListenbrainz())],
    ['Music server', () => import('../features/sources/servers').then((m) => m.startServers())],
    ['Sync Mode', () => import('../features/syncmode/syncmode').then((m) => m.startSyncMode())],
    ['Plugins', () => import('../features/plugins/host').then((m) => m.startPlugins())],
    ['Theme code', () => import('../features/settings/themeCodeHost').then((m) => m.startThemeCode())],
    // After Plugins: the moved plugin's first calls find the interface listening.
    ['Discord plugin', () => import('../features/addons/discordMove').then((m) => m.startDiscordMove())],
    ['Spotify key notice', () => import('../features/sources/spotifyKeyNotice').then((m) => m.startSpotifyKeyNotice())],
    ['Auto sync', () => import('../features/sources/autosync').then((m) => m.startAutoSync())],
    ['Phone remote', () => import('../features/remote/remote').then((m) => m.startRemote())],
    ['Streaming overlay', () => import('../features/remote/remote').then((m) => m.startOverlay())],
    ['Sliders under a swipe', () => import('../shared/ui/sliderSwipe').then((m) => m.startSliderSwipe())],
    ['Phone songs', () => import('../features/add/phoneMusic').then((m) => m.startPhoneMusic())],
    ['Jump List', () => import('../features/home/jumpList').then((m) => m.startJumpList())],
    ['Opened links', () => import('../features/share/openedLink').then((m) => m.startOpenedLinks())],
    ['Offline copies', () => import('../features/offline/offline').then((m) => m.startOffline())],
    ['Lyrics backfill', () => import('../features/library/lyricsBackfill').then((m) => m.startLyricsBackfill(api.lyricsBackfill))],
    ['Files from your devices', () => import('../features/filesend/filesend').then((m) => m.startFileSend())],
    ['Scan progress', () => import('../features/library/scanProgress').then((m) => m.startScanProgress())],
    ['Taste signals', () => import('../features/player/tasteLoad').then((m) => m.startTaste())],
    ['Metronome', () => import('../features/player/metronome').then((m) => m.followSong())],
    ['Resume long songs', () => import('../features/player/resumeLong').then((m) => m.startResume())],
    ['Book chapters', () => import('../features/player/chaptersLoad').then((m) => m.startChapters())],
    ['Volume per source', () => import('../features/player/volumePerSource').then((m) => m.startVolumePerSource(() => useSettings.getState().settings.volumePerSource))],
    ['Sweet fades', () => import('../features/player/sweetLoad').then((m) => m.startSweetLoad(() => useSettings.getState().settings.sweetFades))],
    ['Volume per device', () => import('../features/player/volumePerDevice').then((m) => m.startVolumePerDevice(() => useSettings.getState().settings.volumePerDevice))],
    ['Living room', () => import('../features/livingRoom/livingRoom').then((m) => m.startLivingRoom(() => useSettings.getState().settings.livingRoom, (f) => useSettings.subscribe(f)))],
    ['TV home', () => import('../features/livingRoom/tvEntry').then((m) => m.startTvHome(() => useSettings.getState().settings.livingRoom && useSettings.getState().settings.tvHome, (f) => useSettings.subscribe(f), () => useStore.getState().go({ name: 'tv' })))],
    ['Search forms', () => import('../features/search/readyForms').then((m) => m.startReadyForms(() => useStore.getState().tracks, (f) => useStore.subscribe(f)))],
    ['Tempo estimate', () => import('../features/library/libraryScan').then((m) => m.startLibraryScan(() => useSettings.getState().settings.tempoScan, api.tempoScan))],
    ['Volume normalisation offered', () => import('../features/player/normaliseOffer').then((m) => m.startNormaliseOffer())],
    ['Loudness', () => import('../features/library/libraryScan').then((m) => m.startLibraryScan(() => !phoneApp && normalisation(useSettings.getState().settings).on, api.loudnessScan))],
    ['Podcast check', () => import('../features/podcasts/check').then((m) => m.startPodcastCheck(() => useSettings.getState().settings.podcasts && useSettings.getState().settings.podcastCheck))],
    ['A–B loop', () => import('../features/player/abLoop').then((m) => m.startLoop())],
    ['Alarm', () => import('../features/player/alarm').then((m) => m.startAlarm())],
    ['Listening rooms', () => import('../features/rooms/rooms').then((m) => m.startRooms())],
  ]
  void Promise.allSettled(
    starts.filter(([name]) => !isCutStarter(name)).map(async ([name, start]) => {
      try {
        const off = await start()
        if (dead) off()
        else offs.push(off)
      } catch (e) {
        reportError('startup', e, `${name} did not start`)
      }
    }),
  ).finally(() => {
    void api.appReady().catch(() => {})
    preloadPages()
  })
  return () => {
    dead = true
    offs.splice(0).forEach((f) => f())
  }
}
