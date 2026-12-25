import { CaretDown, CheckCircle, Heart, Microphone, Play, Rss, SpinnerGap } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { api, type PodcastFeed } from '../../shared/api'
import { remoteArt } from '../../shared/art'
import { formatDuration } from '../../shared/format'
import { dateLocale, tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { LoadFailed } from '../../shared/ui/LoadFailed'
import { PageHeader } from '../../shared/ui/PageHeader'
import { usePlayer } from '../player/store'
import { episodeDate, episodeQueue } from './episode'
import { fresh, load, save, seen, toggle, type Marks } from './played'
import { notifyError } from '../../app/notifyError'
import { copyText } from '../../app/copyText'
import { FIELD, SearchField } from '../../shared/ui/Field'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Section } from '../../shared/ui/Section'

/**
 * Podcasts: the shows are open RSS feeds whose address you type (only that address is asked for; the episodes' audio comes
 * from the servers the feed names). Keep a show with its heart; an episode of 20 minutes and more starts again where it
 * was left, as any long song does.
 */
export function PodcastsView() {
  const [kept, setKept] = useState<PodcastFeed[] | null>(null)
  const [show, setShow] = useState<PodcastFeed | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [marks, setMarks] = useState<Marks>(load)
  const [news, setNews] = useState<string[]>([])
  const [paste, setPaste] = useState('')
  const change = (m: Marks) => (setMarks(m), save(m))
  const [failed, setFailed] = useState(false)
  const readKept = useCallback(() => {
    setFailed(false)
    api.podcastKept().then(setKept, (e) => (setFailed(true), notifyError(e)))
  }, [])
  useEffect(readKept, [readKept])
  const open = (url: string) => {
    if (!url.trim() || busy) return
    setBusy(true)
    api
      .podcastFeed(url)
      .then((f) => {
        const m = load()
        setNews(fresh(m, f.url, f.episodes.map((e) => e.id)))
        change(seen(m, f.url, f.episodes.map((e) => e.id)))
        setShow(f)
      }, notifyError)
      .finally(() => setBusy(false))
  }
  const mine = show ? !!kept?.some((k) => k.url === show.url) : false
  return (
    <>
      <PageHeader title={show ? show.title : tr('Podcasts')} sub={show ? show.author : tr('Open RSS feeds: type a feed’s address. Only that address is asked for; nothing else is sent.')} />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          open(text)
        }}
        className="flex shrink-0 items-center gap-3 pb-4"
      >
        <SearchField icon={Rss} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Feed address')} aria-label={tr('Podcast feed address')} className="flex-1" />
        <Button type="submit" disabled={busy || !text.trim()}>
          {busy && <SpinnerGap size={14} className="animate-spin" />}
          {tr('Open')}
        </Button>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {show ? (
          <>
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <Button variant="ghost" onClick={() => setShow(null)}>
                {tr('Back')}
              </Button>
              <RoundButton label={mine ? tr('Forget this podcast') : tr('Keep this podcast')} kind="plain" size="sm" aria-pressed={mine} onClick={() => void api.podcastKeep(show, !mine).then(setKept, notifyError)}>
                <Heart weight={mine ? 'fill' : 'regular'} size={18} />
              </RoundButton>
              <Button variant="ghost" disabled={busy} onClick={() => open(show.url)}>
                {tr('Refresh')}
              </Button>
              <span className="text-xs text-ink-2">{trn(show.episodes.length, '{n} episode', '{n} episodes')}</span>
              {news.length > 0 && <span className="text-xs font-semibold">{trn(news.length, '{n} new episode', '{n} new episodes')}</span>}
            </div>
            <ul className="flex flex-col">
              {show.episodes.map((e) => (
                <li key={e.id} className="flex items-center gap-3 border-t border-line-soft py-2.5">
                  <RoundButton
                    label={tr('Play {title}', { title: e.title })}
                    kind="soft"
                    onClick={() => {
                      const q = episodeQueue(show, e)
                      if (!marks.played.includes(e.id)) change(toggle(marks, e.id))
                      usePlayer.getState().playTracks(q.tracks, q.index)
                    }}
                  >
                    <Play weight="fill" size={16} />
                  </RoundButton>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${marks.played.includes(e.id) ? 'text-ink-3' : ''}`}>{news.includes(e.id) ? `${tr('New')} · ` : ''}{e.title}</span>
                    <span className="block truncate text-xs text-ink-2">{[episodeDate(e.published, dateLocale()), e.durationMs ? formatDuration(e.durationMs) : ''].filter(Boolean).join(' · ')}</span>
                  </span>
                  <RoundButton label={marks.played.includes(e.id) ? tr('Mark as unplayed') : tr('Mark as played')} kind="plain" size="sm" onClick={() => change(toggle(marks, e.id))}>
                    <CheckCircle weight={marks.played.includes(e.id) ? 'fill' : 'regular'} size={18} />
                  </RoundButton>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {kept?.length ? (
              <Section kicker title={tr('Your podcasts')}>
                <ul className="flex flex-col">
                  {kept.map((k) => (
                    <li key={k.url} className="flex items-center gap-3 border-t border-line-soft py-2.5">
                      <Cover title={k.title} art={k.image ? [remoteArt(k.image)] : []} size={36} />
                      <button type="button" onClick={() => open(k.url)} className="min-w-0 flex-1 text-start">
                        <span className="block truncate font-medium">{k.title}</span>
                        <span className="block truncate text-xs text-ink-2">{k.author}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <Button variant="ghost" className="w-fit" onClick={() => void api.podcastExport().then((t) => copyText(t, tr('Copied to clipboard')), notifyError)}>
                  {tr('Copy the list as OPML')}
                </Button>
              </Section>
            ) : (
              kept && <EmptyState icon={Microphone} text={tr('Open a feed and keep it with its heart: it waits here.')} />
            )}
            {!kept && failed && <LoadFailed onRetry={readKept} />}
            <details className="group/opml pt-6">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-sm text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
                {tr('Import from an OPML file')} <CaretDown size={14} className="transition-transform group-open/opml:rotate-180" />
              </summary>
              <p className="py-2 text-xs text-ink-2">{tr('Paste the text of the OPML file your podcast app exported. The shows are kept; nothing is asked of their servers.')}</p>
              <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={5} aria-label={tr('OPML text')} className={`${FIELD} h-auto! w-full py-2 font-mono text-xs!`} />
              <Button className="mt-2" disabled={!paste.trim()} onClick={() => api.podcastImport(paste).then((k) => (setKept(k), setPaste('')), notifyError)}>
                {tr('Import')}
              </Button>
            </details>
          </>
        )}
      </div>
    </>
  )
}
