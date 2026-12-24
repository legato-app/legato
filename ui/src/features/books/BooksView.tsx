import { BookOpen, Play } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { useStore } from '../../app/store'
import { remoteArt } from '../../shared/art'
import { formatDuration } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { PageHeader } from '../../shared/ui/PageHeader'
import { onMenu } from '../../shared/ui/ContextMenu'
import { trackMenu } from '../menus'
import { load } from '../player/resumeLong'
import { usePlayer } from '../player/store'
import { setEffects } from '../editor/editor'
import { songKey } from '../player/effects'
import { pickBooks, progress } from './books'
import { loadSpeeds, saveSpeeds, STEPS, withSpeed } from './speed'
import { EmptyState } from '../../shared/ui/EmptyState'

/** Audiobooks (Settings › General › Audiobooks, off by default): the books apart from music, with where each was left. Playing one picks it up there. */
export function BooksView() {
  const tracks = useStore((s) => s.tracks)
  const books = useMemo(() => pickBooks(tracks), [tracks])
  const points = useMemo(load, [])
  const [speeds, setSpeeds] = useState(loadSpeeds)
  const pick = (key: string, v: number) => {
    // Read again: a merge of two songs may have moved a speed since the page opened (`followMergedSongs`).
    const next = withSpeed(loadSpeeds(), key, v)
    setSpeeds(next)
    saveSpeeds(next)
    // The book on now moves to it at once.
    if (songKey(usePlayer.getState().now) === key) setEffects({ tempo: v, on: true })
  }
  return (
    <>
      <PageHeader title={tr('Audiobooks')} sub={books.length ? trn(books.length, '{n} audiobook', '{n} audiobooks') : ''} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {books.length ? (
          <ul className="flex flex-col">
            {books.map((b, i) => {
              const p = progress(points, b)
              return (
                <li key={b.id} onContextMenu={onMenu(() => trackMenu(b, { list: books, index: i }))} className="flex items-center gap-3 border-t border-line-soft py-2.5">
                  <Cover title={b.title} art={b.art ? [remoteArt(b.art)] : []} size={48} className="rounded-lg!" />
                  <RoundButton label={tr('Play {title}', { title: b.title })} kind="soft" onClick={() => usePlayer.getState().playTracks(books, i)}>
                    <Play weight="fill" size={16} />
                  </RoundButton>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{b.title}</span>
                    <span className="block truncate text-xs text-ink-2">{[b.artist, formatDuration(b.durationMs)].filter(Boolean).join(' · ')}</span>
                    <span className="mt-1 flex items-center gap-1 text-xs" role="group" aria-label={tr('Speed')}>
                      {STEPS.map((v) => (
                        <button key={v} type="button" aria-pressed={(speeds[`t:${b.id}`] ?? 1) === v} onClick={() => pick(`t:${b.id}`, v)} className={`rounded-full px-2 py-0.5 ${(speeds[`t:${b.id}`] ?? 1) === v ? 'bg-raised text-ink' : 'text-ink-2 hover:text-ink'}`}>
                          {v}×
                        </button>
                      ))}
                    </span>
                    {p && (
                      <span className="mt-1 flex items-center gap-2 text-xs text-ink-2">
                        <span className="h-1 w-32 overflow-hidden rounded-full bg-recess" aria-hidden>
                          <span className="block h-full bg-ink-3" style={{ width: `${Math.round(p.share * 100)}%` }} />
                        </span>
                        {tr('{time} left', { time: formatDuration((b.durationMs ?? 0) - p.ms) })}
                      </span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <EmptyState icon={BookOpen} text={tr('No audiobook yet: an .m4b file, a long file tagged as an audiobook, a file of two hours and more or one in a folder you mark in Accounts shows here.')} />
        )}
      </div>
    </>
  )
}
