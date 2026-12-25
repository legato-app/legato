import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { importedTheme, undoAddedTheme } from '../../shared/theme/theme'
import { ask } from '../../shared/ui/Ask'
import { joinThemes } from '../settings/themeJoin'
import { askAboutLayout } from '../settings/themeLayoutImport'
import { reviewThemeCode } from '../settings/themeCode'
import { nameOfFile, songLists, type DropKind } from './dropKinds'
import { notifyError } from '../../app/notifyError'

/**
 * Legato's own files dropped on the window, each opened the way its page opens it: each song list becomes a playlist, one
 * after the other (found on YouTube like Add music's; Cancel leaves the ones after it too), a theme joins My themes and is
 * applied at once (Undo in the message; a question only when it rearranges the app, or brings code not allowed on this PC),
 * a backup replaces the library after a question. The files are untrusted: Rust checks size and shape (`import_song_list`,
 * `import_theme`, `library_restore`).
 * A remix is `editor/remixFile`.
 */
export async function openDropped(kind: Exclude<DropKind, 'remix'>, path: string, dropped = [path]) {
  const { notify } = useStore.getState()
  const fail = (error: unknown) => void notifyError(error)
  try {
    if (kind === 'songlist') {
      for (const list of songLists(dropped)) if ((await useStore.getState().importSongList(nameOfFile(list), null, list)) === 'canceled') return
    } else if (kind === 'theme') {
      const theme = importedTheme(await api.importTheme(path))
      const accepted = await askAboutLayout(theme)
      if (!accepted) return
      // Read after the question: the settings may have moved meanwhile (Sync Mode).
      const before = useSettings.getState().settings
      const joined = joinThemes(accepted)
      if (!joined) return
      const undo = () => useSettings.getState().update(undoAddedTheme(useSettings.getState().settings, before, joined))
      const name = joined.theme.name
      notify(joined.added ? tr('Theme “{name}” added', { name }) : tr('Applied: {name}', { name }), { action: { label: tr('Undo'), run: undo }, guarded: true })
      await reviewThemeCode(joined.theme)
    } else if (await ask({ title: tr('Replace your library with this backup?'), body: tr('Your playlists, likes, history and settings become the backup’s, then Legato restarts.'), ok: tr('Restore') })) {
      await api.libraryRestore(path)
    }
  } catch (e) {
    fail(e)
  }
}
