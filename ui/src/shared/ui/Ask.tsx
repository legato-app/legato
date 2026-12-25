import { useState } from 'react'
import { create } from 'zustand'
import { tr } from '../i18n/i18n'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { FIELD } from './Field'

/**
 * The app's own confirm / prompt. window.confirm is async under Tauri's dialog plugin (a Promise, always truthy) and
 * prompt is an unthemed, untranslated browser box: never use either.
 */
type Request = {
  id: number
  title: string
  body?: string
  ok: string
  /** The other button's words (default: Cancel). Given, it is also the default one: Enter keeps things as they are. */
  cancel?: string
  /** A second way to say yes, between Cancel and OK. */
  other?: string
  /** Text asked for (prompt); undefined = yes / no. */
  text?: string
  /** Says what is wrong with the text typed: shown under it, and OK waits. */
  wrong?: (text: string) => string | undefined
  done: (answer: string | boolean | null) => void
}

const useAsk = create<{ open: Request | null }>(() => ({ open: null }))
let seq = 0

function show(r: Omit<Request, 'done' | 'id'>): Promise<string | boolean | null> {
  return new Promise((done) => {
    // A second question replaces the first, which counts as canceled.
    const old = useAsk.getState().open
    old?.done(old.text === undefined ? false : null)
    useAsk.setState({ open: { ...r, id: ++seq, done } })
  })
}

/** Yes / no; resolves false on Cancel, Escape or a click outside. */
export async function ask(o: { title: string; body?: string; ok: string; cancel?: string }): Promise<boolean> {
  return (await show(o)) === true
}

/** Two ways to go on, or neither: null on Cancel, Escape or a click outside. */
export async function askChoice(o: { title: string; body?: string; ok: string; other: string }): Promise<'ok' | 'other' | null> {
  const answer = await show(o)
  if (answer === true) return 'ok'
  return answer === 'other' ? 'other' : null
}

/** One line of text; resolves null when canceled or left empty. */
export async function askText(o: { title: string; ok: string; value?: string; wrong?: Request['wrong'] }): Promise<string | null> {
  const a = await show({ title: o.title, ok: o.ok, text: o.value ?? '', wrong: o.wrong })
  return typeof a === 'string' && a.trim() ? a.trim() : null
}

/** Mounted once in App. */
export function Asker() {
  const open = useAsk((s) => s.open)
  return open && <Question key={open.id} r={open} />
}

function Question({ r }: { r: Request }) {
  const [text, setText] = useState(r.text ?? '')
  const end = (answer: string | boolean | null) => {
    useAsk.setState({ open: null })
    r.done(answer)
  }
  const cancel = () => end(r.text === undefined ? false : null)
  const wrong = text.trim() ? r.wrong?.(text) : undefined
  const ok = () => !wrong && end(r.text === undefined ? true : text)
  return (
    <Dialog title={r.title} onClose={cancel}>
      {r.body && <p className="text-sm wrap-anywhere whitespace-pre-line text-ink-2">{r.body}</p>}
      {r.text !== undefined && (
        <input
          value={text}
          maxLength={100}
          aria-label={r.title}
          aria-invalid={!!wrong || undefined}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && ok()}
          className={FIELD}
        />
      )}
      {wrong && (
        <p role="alert" className="text-xs text-ink-2">
          {wrong}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" data-default={r.cancel ? true : undefined} onClick={cancel}>
          {r.cancel ?? tr('Cancel')}
        </Button>
        {r.other && (
          <Button variant="ghost" onClick={() => end('other')}>
            {r.other}
          </Button>
        )}
        <Button data-default={r.cancel ? undefined : true} onClick={ok} disabled={!!wrong || (r.text !== undefined && !text.trim())}>
          {r.ok}
        </Button>
      </div>
    </Dialog>
  )
}
