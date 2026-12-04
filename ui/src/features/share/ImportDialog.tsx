import { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../../app/store'
import { api, type SharePreview } from '../../shared/api'
import { region } from '../../shared/format'
import { Button } from '../../shared/ui/Button'
import { Stat } from '../../shared/ui/controls'
import { Dialog } from '../../shared/ui/Dialog'
import { Picture } from '../../shared/ui/Picture'
import { tr } from '../../shared/i18n/i18n'

/** Shared code (pasted, QR image, nearby) → its password if protected → preview → the import screen → new custom playlist. */
export function ImportDialog({ code }: { code: string }) {
  const { importSpotifyLists, running } = useStore(useShallow(({ importSpotifyLists, importRun }) => ({ importSpotifyLists, running: !!importRun })))
  const [preview, setPreview] = useState<SharePreview>()
  // A protected share: its password asked for, then asked again after a wrong one. Kept here only, for as long as the box.
  const [locked, setLocked] = useState<'asked' | 'wrong'>()
  const [password, setPassword] = useState('')
  const [opening, setOpening] = useState(false)
  const close = useCallback(() => useStore.setState({ incoming: undefined }), [])
  const show = useCallback(
    (p: SharePreview | null, typed?: string) => {
      if (!p) return setLocked(typed === undefined ? 'asked' : 'wrong')
      // One song: it plays, no playlist to import (a few songs: the box below).
      if (p.tracks !== 1) return setPreview(p)
      close()
      void import('./playShared').then((m) => m.playSharedSong(code, undefined, typed))
    },
    [code, close],
  )
  const fail = useCallback(
    (e: unknown) => {
      useStore.setState({ error: String(e) })
      close()
    },
    [close],
  )
  // False once the box is gone: a password's answer that comes late must not play or show anything.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    // A second run (strict mode, a new code) must not play the song twice.
    let alive = true
    api.sharePreview(code).then(
      (p) => alive && show(p),
      (e) => alive && fail(e),
    )
    return () => {
      alive = false
      mounted.current = false
    }
  }, [code, show, fail])

  const unlock = () => {
    setOpening(true)
    api.sharePreview(code, password).then(
      (p) => mounted.current && (setOpening(false), show(p, password)),
      (e) => mounted.current && fail(e),
    )
  }

  // The import screen takes it from here: covers landing, Cancel, the playlist to open at the end.
  const run = () => {
    close()
    void importSpotifyLists(() => api.shareImport(code, region(), locked ? password : undefined), 'shared')
  }

  return (
    <Dialog title={preview?.name || tr('Shared playlist')} kicker={tr('Import a shared playlist')} onClose={close}>
      {!preview && locked && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            unlock()
          }}
        >
          <p className="text-sm text-ink-2">{tr('This playlist is protected by a password')}</p>
          <input autoFocus type="password" autoComplete="off" aria-label={tr('Password')} placeholder={tr('Password')} value={password} readOnly={opening} onChange={(e) => setPassword(e.target.value)} className="h-9 w-full rounded-md border border-line bg-bg px-3 text-sm" />
          {locked === 'wrong' && !opening && (
            <p role="alert" className="text-xs">
              {tr('Wrong password, or a damaged link')}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              {tr('Cancel')}
            </Button>
            <Button type="submit" disabled={!password || opening}>
              {tr('Open')}
            </Button>
          </div>
        </form>
      )}
      {preview && (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <Stat label={tr('Tracks')} value={preview.tracks} />
            <Stat label={tr('In your library')} value={preview.known} />
            <Stat label={tr('To look up')} value={preview.tracks - preview.known - preview.ready} />
          </div>
          {preview.by && (
            <p className="flex items-center gap-2 text-xs text-ink-2">
              {/* A fixed round tile: the picture when the link has a valid one, else the name's initial; no layout jump either way. */}
              <span aria-hidden className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-raised text-[0.6875rem] font-bold text-ink-2">
                <Picture url={preview.avatarUrl} className="size-full object-cover" fallback={Array.from(preview.by.name.trim())[0]?.toUpperCase() ?? '?'} />
              </span>
              {preview.avatarUrl ? tr('Shared by {name} (name and picture not verified)', { name: preview.by.name }) : tr('Shared by {name} (not verified)', { name: preview.by.name })}
            </p>
          )}
          <p className="text-xs text-ink-2">{tr('Missing tracks are looked up on YouTube and Apple Music. You get a custom playlist you can edit.')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              {tr('Cancel')}
            </Button>
            {/* One import at a time: another one is on its screen or in its toast. */}
            <Button disabled={running} onClick={run}>
              {running ? tr('Importing…') : tr('Import')}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  )
}
