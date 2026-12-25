import { ArrowSquareOut, Check, DotsThree, MicrophoneStage, Plus } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Fragment, useMemo, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type ListRef } from '../../shared/api'
import { remoteArt } from '../../shared/art'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { PageHeader } from '../../shared/ui/PageHeader'
import { ArtistAbout } from '../library/ArtistAbout'
import { PlayAll, ShuffleRound, totalTime } from '../library/LibraryView'
import { TrackTable } from '../library/TrackTable'
import { useExplicit } from '../library/useExplicit'
import { addToLibraryItem, tracksMenu } from '../menus'
import { useCoverTint } from '../player/coverTint'
import { remoteTrack } from '../player/store'
import { NoAnswer, useAnswer } from './answer'
import { isAlbum, listUrl } from './lists'
import { YouTubeShelf } from './YouTubeShelf'

/** YouTube Music's own words for a list, in the user's language; another one is shown as it comes. */
const KINDS: Record<string, string> = { Album: msg('Album'), Single: msg('Single'), Playlist: msg('Playlist') }

/** Into the account's library, or out of it: shows what the account answered, never a guess. */
function SaveButton({ list, saveId, account, saved: before }: { list: ListRef; saveId: string; account: string; saved: boolean }) {
  const [saved, setSaved] = useState(before)
  const [busy, setBusy] = useState(false)
  const change = () => {
    setBusy(true)
    void api
      .ytmSave(list, saveId, account, !saved)
      .then(() => setSaved(!saved), notifyError)
      .finally(() => setBusy(false))
  }
  return (
    <Button variant="ghost" disabled={busy} onClick={change}>
      {saved ? <Check size={16} weight="bold" /> : <Plus size={16} />} {saved ? tr('Saved') : tr('Save')}
    </Button>
  )
}

/** An album or a playlist of YouTube Music (view `ytmList`): its header, its songs, its other versions. `title`, `art`: its card's, shown while it loads. */
export function ListView({ list, title, art }: { list: ListRef; title: string; art?: string }) {
  const go = useStore((s) => s.go)
  const key = JSON.stringify(list)
  const { answer: page, error, retry } = useAnswer(key, () => api.ytmPage(list))
  const songs = useMemo(() => (page?.tracks ?? []).map(remoteTrack), [page])
  const { kept, hidden } = useExplicit(songs)
  const cover = page?.art ?? art
  const covers = cover ? [remoteArt(cover)] : []
  const tint = useCoverTint(covers[0])
  const name = page?.title || title
  const kind = page?.kind ?? (isAlbum(list) ? 'Album' : 'Playlist')
  // A playlist's owner is no artist.
  const albumArtist = isAlbum(list) ? page?.by.find(({ channel }) => channel) : undefined
  const menu = () =>
    tracksMenu(kept, [
      addToLibraryItem(kept),
      albumArtist && { id: 'goToArtist', label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: () => go({ name: 'artist', artist: albumArtist.name, channel: albumArtist.channel! }) },
      { label: tr('Open in YouTube Music'), icon: <ArrowSquareOut size={16} />, onSelect: () => void openUrl(listUrl(list)).catch(notifyError) },
    ])
  const details = page && [page.year, trn(kept.length, '{n} song', '{n} songs'), totalTime(kept), hidden.length > 0 && trn(hidden.length, '{n} explicit song hidden', '{n} explicit songs hidden')].filter(Boolean).join(' · ')
  return (
    <>
      <PageHeader
        onContextMenu={onMenu(menu)}
        art={(size) => <Cover title={name} art={covers} size={size} eager className="border-0" />}
        tint={tint}
        kicker={KINDS[kind] ? tr(KINDS[kind]) : kind}
        title={name}
        sub={
          page && (
            <span className="flex flex-wrap items-center gap-x-2">
              {page.by.map(({ name: artist, channel }, at) => (
                <Fragment key={at}>
                  {/* A playlist's owner is no artist: their name only. */}
                  {channel && isAlbum(list) ? (
                    <button onClick={() => go({ name: 'artist', artist, channel })} className="font-semibold text-ink hover:underline">
                      {artist}
                    </button>
                  ) : (
                    <span className="font-semibold text-ink">{artist}</span>
                  )}
                  <span aria-hidden>·</span>
                </Fragment>
              ))}
              {details}
            </span>
          )
        }
        notice={
          page && !page.complete && (
            <p className="mt-1">
              {tr('Some of its songs couldn’t be read.')}{' '}
              <button onClick={retry} className="font-semibold text-ink hover:underline">
                {tr('Try again')}
              </button>
            </p>
          )
        }
        actions={
          page && (
            <>
              <PlayAll tracks={kept} />
              <ShuffleRound tracks={kept} />
              {page.saveId && page.account && page.saved !== null && <SaveButton key={key} list={list} saveId={page.saveId} account={page.account} saved={page.saved} />}
              <RoundButton label={tr('More')} kind="plain" onClick={(e) => openMenu(e, menu())}>
                <DotsThree size={20} weight="bold" />
              </RoundButton>
            </>
          )
        }
      />
      <TrackTable
        tracks={kept}
        empty={error ? <NoAnswer error={error} retry={retry} /> : page ? tr('No songs.') : <LoadingMark kind="ytm" />}
        footer={
          page && (page.about || page.shelves.length > 0) ? (
            <div className="flex flex-col gap-9 px-3 pt-9 pb-8">
              {page.about && <ArtistAbout text={page.about} />}
              {page.shelves.map((shelf, at) => (
                <YouTubeShelf key={at} shelf={shelf} />
              ))}
            </div>
          ) : undefined
        }
      />
    </>
  )
}
