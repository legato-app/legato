import { openUrl } from '@tauri-apps/plugin-opener'
import { notifyError } from '../../app/notifyError'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { linkedPieces, parseNotes } from './notes'

// The release script's headers and sentence, said in the user's language; the lines stay as written (English). New and
// Faster: notes written before 2026-11-05.
const SAID: Record<string, string> = {
  Added: msg('Added'),
  Fixed: msg('Fixed'),
  'Performance improved': msg('Performance improved'),
  'Full Changelog': msg('Full Changelog'),
  Contributors: msg('Contributors'),
  New: msg('New'),
  Faster: msg('Faster'),
  'Small fixes and improvements.': msg('Small fixes and improvements.'),
}
const say = (s: string) => (SAID[s] ? tr(SAID[s]) : s)

/** A line of the notes, its GitHub links opening in the browser. */
const Line = ({ line }: { line: string }) =>
  linkedPieces(line).map(({ text, href }) =>
    href ? (
      <button key={href} type="button" onClick={() => void openUrl(href).catch(notifyError)} title={href} className="text-ink underline-offset-2 hover:underline">
        {text}
      </button>
    ) : (
      text
    ),
  )

/** "What's new": the notes grouped (Added, Fixed, Performance improved), each line a bullet. */
export function ReleaseNotes({ text }: { text: string }) {
  const { parts, more, other } = parseNotes(text)
  return (
    <span className="mt-1 flex flex-col gap-2">
      {other && <span>{say(other)}</span>}
      {parts.map((p, i) => (
        <span key={i} className="flex flex-col gap-0.5">
          {p.title && <span className="font-semibold text-ink">{say(p.title)}</span>}
          <ul className="list-disc ps-4">
            {p.lines.map((l, j) => (
              <li key={j}>
                <Line line={l} />
              </li>
            ))}
          </ul>
        </span>
      ))}
      {more > 0 && <span>{trn(more, 'And {n} more', 'And {n} more')}</span>}
    </span>
  )
}
