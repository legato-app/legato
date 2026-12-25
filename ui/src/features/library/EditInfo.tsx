import { Image, MagnifyingGlass, Trash } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type SongRelease } from '../../shared/api'
import { explain } from '../../shared/errors'
import { coverRewritten, trackArt } from '../../shared/art'
import { baseName, pickFile } from '../../shared/files'
import { tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Cover } from '../../shared/ui/Cover'
import { Dialog, DialogFoot } from '../../shared/ui/Dialog'
import { useTagEdits } from './albumOrder'
import { canSave, formOf, numberOk, startOf, tagsToWrite, type TagField, type TagForm, type TagStart, withRelease } from './tagForm'
import { notifyError } from '../../app/notifyError'
import { FIELD } from '../../shared/ui/Field'


/**
 * Tags written into the files themselves (other players see them too), for one song or several (an album, a selection).
 * Several: a field they share starts with its value, one that differs starts empty and stays as each file has it unless
 * typed in; they can be numbered in their order.
 */
export function EditInfo({ tracks, onClose }: { tracks: LibraryTrack[]; onClose: () => void }) {
  const one = tracks.length === 1
  const first = tracks[0]
  const [start, setStart] = useState<TagStart | null>(null)
  const [form, setForm] = useState<TagForm | null>(null)
  const [number, setNumber] = useState(false)
  // undefined = cover kept, null = taken off, else the picture file picked and what to draw of it.
  const [cover, setCover] = useState<{ path: string; preview: string | null } | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  // MusicBrainz' releases of this song, once asked (one song only): null = not asked.
  const [releases, setReleases] = useState<SongRelease[] | null>(null)
  const [looking, setLooking] = useState(false)
  useEffect(() => {
    let live = true
    // Files not read: the library's title, artist and album to start from.
    void api
      .readTags(tracks.map((t) => t.id))
      .catch(() => [])
      .then((files) => {
        if (!live) return
        const s = startOf(tracks, files)
        setStart(s)
        setForm(formOf(s))
      })
    return () => {
      live = false
    }
  }, [tracks])
  const pick = async () => {
    const file = await pickFile({ filters: [{ name: tr('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] }).catch((e) => void useStore.setState({ error: String(e) }))
    // Too big or not readable: said now, not at Save.
    if (file) await api.pickedCover(file).then((preview) => setCover({ path: file, preview }), notifyError)
  }
  const ok = !!form && !!start && canSave(form, start, one)
  const lookUp = async () => {
    if (!form) return
    setLooking(true)
    try {
      setReleases(await api.songReleases(form.title, form.artist, form.album, first.durationMs))
    } catch (e) {
      notifyError(e)
    } finally {
      setLooking(false)
    }
  }
  const save = async () => {
    if (!form || !start) return
    setBusy(true)
    try {
      const r = await api.editTags(
        tracks.map((t) => t.id),
        { ...tagsToWrite(form, start, { one, number }), coverPath: cover?.path ?? null, removeCover: cover === null },
      )
      if (cover !== undefined) for (const t of tracks) coverRewritten(t.id)
      await useStore.getState().refreshChanged()
      useTagEdits.setState((s) => ({ edits: s.edits + 1 }))
      const { notify } = useStore.getState()
      if (r.saved) notify(one ? tr('Saved in the file') : trn(r.saved, 'Saved in {n} file', 'Saved in {n} files'), { kind: 'ok' })
      if (r.failed.length) {
        const files = r.failed.slice(0, 3).join(', ') + (r.failed.length > 3 ? '…' : '')
        notify(tr('Not saved: {files}', { files }) + (r.reason ? ` (${explain(r.reason).text})` : ''), { kind: 'error' })
      } else onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  }
  const input = (f: TagField, label: string, numeric = false) =>
    form && (
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-ink-2">
        {label}
        <input
          value={form[f]}
          maxLength={numeric ? 4 : 500}
          inputMode={numeric ? 'numeric' : undefined}
          placeholder={start?.[f] === null ? tr('Several values: kept') : undefined}
          aria-invalid={numeric && !numberOk(form[f]) ? true : undefined}
          onChange={(e) => setForm({ ...form, [f]: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && ok && !busy && void save()}
          className={FIELD}
        />
      </label>
    )
  return (
    <Dialog title={one ? tr('Edit song info') : trn(tracks.length, 'Edit info of {n} song', 'Edit info of {n} songs')} kicker={one ? first.ids.local?.split(/[\\/]/).pop() : undefined} onClose={onClose}>
      <div className="flex flex-wrap gap-4 phone:flex-col phone:flex-nowrap">
        <div className="flex min-w-28 shrink-0 flex-col gap-2 phone:w-full phone:flex-row phone:flex-wrap phone:items-center">
          <Cover title={(one ? form?.title : form?.album) || first.title} art={cover === undefined ? trackArt(first) : cover?.preview ? [cover.preview] : []} size={112} />
          {cover && <p className="w-0 min-w-full truncate text-[0.6875rem] text-ink-2" title={cover.path}>{tr('New: {name}', { name: baseName(cover.path) })}</p>}
          <Button variant="ghost" onClick={() => void pick()}>
            <Image size={14} /> {tr('Cover…')}
          </Button>
          {cover !== null && (
            <Button variant="ghost" onClick={() => setCover(null)}>
              <Trash size={14} /> {tr('No cover')}
            </Button>
          )}
        </div>
        {form ? (
          <div className="flex min-w-0 flex-1 basis-52 flex-col gap-3 phone:basis-auto">
            {one && input('title', tr('Title'))}
            {input('artist', tr('Artist'))}
            {input('album', tr('Album'))}
            {input('albumArtist', tr('Album artist'))}
            <div className="flex gap-3">
              {input('genre', tr('Genre'))}
              {input('year', tr('Year'), true)}
            </div>
            <div className="flex gap-3">
              {input('bpm', tr('BPM'), true)}
              {input('key', tr('Key'))}
            </div>
            <div className="flex gap-3">
              {!number && input('track', tr('Track'), true)}
              {input('disc', tr('Disc'), true)}
            </div>
            {!one && (
              <label className="flex items-center gap-2 text-[0.8125rem]">
                <input type="checkbox" className="size-3.5 accent-ink" checked={number} onChange={(e) => setNumber(e.target.checked)} />
                {tr('Number them 1 to {n} in this order', { n: tracks.length })}
              </label>
            )}
            {one && (
              <div className="flex flex-col gap-1.5">
                <Button variant="ghost" disabled={looking || !form.title.trim() || !form.artist.trim()} onClick={() => void lookUp()} className="self-start">
                  <MagnifyingGlass size={14} /> {looking ? tr('Looking up…') : tr('Look up on MusicBrainz')}
                </Button>
                {releases && !releases.length && <p className="text-xs text-ink-2">{tr('MusicBrainz knows no release of this song')}</p>}
                {releases && releases.length > 0 && (
                  <ul aria-label={tr('Releases on MusicBrainz')} className="flex max-h-40 flex-col overflow-y-auto rounded-md border border-line">
                    {releases.map((r, i) => (
                      <li key={i}>
                        <button
                          onClick={() => {
                            setForm(withRelease(form, r))
                            setReleases(null)
                          }}
                          className="flex w-full flex-col px-3 py-1.5 text-start hover:bg-raised focus-visible:bg-raised"
                        >
                          <span className="truncate text-[0.8125rem] font-medium">{r.album}</span>
                          <span className="truncate text-xs text-ink-2">{[r.albumArtist, r.year, r.kind, r.track !== null && (r.tracks ? tr('Track {n} of {total}', { n: r.track, total: r.tracks }) : tr('Track {n}', { n: r.track })), r.disc !== null && r.disc > 1 && tr('Disc {n}', { n: r.disc }), r.country].filter(Boolean).join(' · ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <p className="text-[0.6875rem] text-ink-3">
              {one ? tr('Written into the file: other players see it too. The sound stays as it is.') : tr('Written into each file: only what you change, the rest stays as each file has it. The sound stays as it is.')}
            </p>
          </div>
        ) : (
          <p className="flex min-w-0 flex-1 basis-52 items-center text-sm phone:basis-auto text-ink-2">{tr('Reading the files…')}</p>
        )}
      </div>
      <DialogFoot>
        <Button variant="ghost" onClick={onClose}>
          {tr('Cancel')}
        </Button>
        <Button data-default disabled={busy || !ok} onClick={() => void save()}>
          {tr('Save')}
        </Button>
      </DialogFoot>
    </Dialog>
  )
}
