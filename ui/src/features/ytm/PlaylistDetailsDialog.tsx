import { useEffect, useRef, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type YtmPlaylistDetails } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { FIELD } from '../../shared/ui/Field'
import { NoAnswer, useAnswer } from './answer'
import { changeOf, nameOk } from './playlistChange'

type Privacy = YtmPlaylistDetails['privacy']

const PRIVACIES: [Privacy, string][] = [
  ['private', msg('Private: only you')],
  ['unlisted', msg('Unlisted: anyone with the link')],
  ['public', msg('Public: anyone can find it')],
]

/** An imported YouTube playlist's name, description and privacy, changed on the account; `id`: its row here. */
export function PlaylistDetailsDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { answer, error, retry } = useAnswer(String(id), () => api.ytmPlaylistDetails(id))
  return (
    <Dialog title={tr('Edit on YouTube Music')} onClose={onClose}>
      {error ? (
        <NoAnswer error={error} retry={retry} />
      ) : !answer ? (
        <p role="status" className="text-sm text-ink-2">
          {tr('Loading')}
        </p>
      ) : answer.owned ? (
        <Details id={id} was={answer} onClose={onClose} />
      ) : (
        <p className="text-sm text-ink-2">{tr('None of the accounts you sync owns this playlist: only its owner can change it.')}</p>
      )}
    </Dialog>
  )
}

function Details({ id, was, onClose }: { id: number; was: YtmPlaylistDetails; onClose: () => void }) {
  const [form, setForm] = useState(was)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  // Closed while it was saving: another playlist's dialog may be open by then.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  const change = changeOf(was, form)
  const badName = form.name.trim() !== was.name.trim() && !nameOk(form.name)
  const send = async () => {
    if (!change || busy) return
    setBusy(true)
    try {
      await api.ytmPlaylistSave(id, change)
      useStore.getState().notify(tr('Changed on YouTube Music'), { kind: 'ok' })
      if (open.current) onClose()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
      setAsking(false)
      void useStore.getState().refreshChanged().catch(notifyError)
    }
  }
  const save = () => (change?.privacy === 'public' ? setAsking(true) : void send())
  if (asking)
    return (
      <>
        <p className="text-sm text-ink-2">{tr('Make this playlist public? Anyone will be able to find it on YouTube Music and see its songs.')}</p>
        <div className="flex justify-end gap-2">
          <Button autoFocus variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
            {tr('Cancel')}
          </Button>
          <Button disabled={busy} onClick={() => void send()}>
            {tr('Make public')}
          </Button>
        </div>
      </>
    )
  return (
    <>
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        {tr('Name')}
        <input autoFocus value={form.name} aria-invalid={badName || undefined} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && save()} className={FIELD} />
        {badName && <span role="alert">{tr('1 to 100 characters, without < or >')}</span>}
      </label>
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        {tr('Description')}
        <textarea rows={4} maxLength={5000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${FIELD} h-auto! resize-y py-2`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        {tr('Who can see it')}
        <select value={form.privacy} onChange={(e) => setForm({ ...form, privacy: e.target.value as Privacy })} className={FIELD}>
          {PRIVACIES.map(([privacy, label]) => (
            <option key={privacy} value={privacy}>
              {tr(label)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {tr('Cancel')}
        </Button>
        <Button data-default disabled={busy || !change} onClick={save}>
          {tr('Save')}
        </Button>
      </div>
    </>
  )
}
