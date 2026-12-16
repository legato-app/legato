import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Effects, type Lmix } from '../../shared/api'
import { saveFile } from '../../shared/files'
import { tr } from '../../shared/i18n/i18n'
import { remoteTrack, usePlayer } from '../player/store'
import { applyPreset, useEditor } from './editor'
import { notifyError } from '../../app/notifyError'
import { copyText } from '../../app/copyText'
import { ask } from '../../shared/ui/Ask'
import { mixSong } from './mixSong'

/**
 * The remix file (`.lmix`, music_dsp::lmix): a YouTube video and the Live Editor's settings for it, or (docs/lmix.md) a
 * library song's own file with them. A YouTube platform's audio is never carried: only the link.
 */
const fail = (error: unknown) => void notifyError(error)

/** Waits (5 s at most) until the editor has loaded this song: its own load would overwrite settings applied sooner. */
function editorOn(song: string): Promise<boolean> {
  if (useEditor.getState().song === song) return Promise.resolve(true)
  return new Promise((done) => {
    const off = useEditor.subscribe((s) => {
      if (s.song !== song) return
      off()
      clearTimeout(timer)
      done(true)
    })
    const timer = setTimeout(() => (off(), done(false)), 5000)
  })
}

/** A remix (read from a file or a link, checked by Rust): its song plays with the Live Editor open on its settings. A carried
 * song plays from its copy in the cache, like a file of this PC. */
async function playRemix(mix: Lmix) {
  const base = { title: mix.title || mix.name, album: null, durationMs: null, isrc: null, musicness: null, explicit: false }
  const song = mix.audio
    ? remoteTrack({ ...base, artist: mix.artist || tr('Local file'), ids: { local: mix.audio }, art: null })
    : remoteTrack({ ...base, artist: mix.artist || 'YouTube', ids: { youtube: mix.video }, art: `https://i.ytimg.com/vi/${mix.video}/hqdefault.jpg` })
  usePlayer.getState().playTracks([song], 0)
  if (await editorOn(mix.audio ? `f:${mix.audio}` : `yt:${mix.video}`)) applyPreset(mix.effects)
  useSettings.getState().update({ editor: true })
  usePlayer.getState().setFull(true)
  useStore.getState().notify(tr('Remix “{name}” opened in the Live Editor', { name: mix.name }))
}

/** A dropped remix file. */
export const openRemix = (path: string) => api.lmixRead(path).then(playRemix).catch(fail)

/** A pasted or opened remix link. */
export const openRemixLink = (link: string) => api.lmixFromLink(link).then(playRemix).catch(fail)

/** The playing YouTube song with the settings now in the editor, as a link to copy (a link never carries audio). */
export async function copyRemixLink(effects?: Effects) {
  const mix = nowRemix(effects)
  if (!mix || mix.audio) return useStore.getState().notify(tr('Only a song playing from YouTube can be shared as a remix file'))
  try {
    await copyText(await api.lmixLink(mix), tr('Remix link copied'))
  } catch (e) {
    fail(e)
  }
}

/** The playing song with the editor's settings: its video, or its library file to carry (`mixSong`); else null. */
function nowRemix(effects: Effects = useEditor.getState().effects): Lmix | null {
  const { now } = usePlayer.getState()
  const song = mixSong(now)
  if (!now || !song) return null
  const mix = { name: now.title || 'Remix', title: now.title, artist: now.artist, effects }
  return 'video' in song ? { ...mix, video: song.video } : { ...mix, video: '', audio: song.audio }
}

/** The playing song with the settings now in the editor, as a file to share. One that carries the song's audio says first
 * whose call that is (the owner's word, 2026-11-11: the user's own music or rights). */
export async function exportRemix(effects?: Effects) {
  const mix = nowRemix(effects)
  if (!mix) return useStore.getState().notify(tr('Only a song playing from YouTube or from your own files can be shared as a remix file'))
  if (mix.audio && !(await ask({ title: tr('Share this song with its audio?'), body: tr('The file carries the song itself. Share only music that is yours or that you may share: that’s your responsibility.'), ok: tr('Share') }))) return
  const name = mix.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Remix'
  try {
    await saveFile({ defaultPath: `${name}.lmix`, filters: [{ name: tr('Legato remix'), extensions: ['lmix'] }] }, (path) => api.lmixWrite(path, mix))
  } catch (e) {
    fail(e)
  }
}
