import { DotsThree, Lightning, PencilSimple, Plus, X } from '@phosphor-icons/react'
import { useShallow } from 'zustand/react/shallow'
import { useMemo, useState } from 'react'
import { useStore } from '../../app/store'
import { type Source } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { starsText } from '../../shared/format'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu } from '../../shared/ui/ContextMenu'
import { RoundButton, Segmented } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { CoverGrid } from '../../shared/ui/CoverGrid'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PageHeader } from '../../shared/ui/PageHeader'
import { SMART_FIELDS, type SmartField, type SmartList, type SmartRule } from '../../shared/theme/theme'
import { tracksMenu } from '../menus'
import { coverTracks } from '../library/covers'
import { Facts, PlayAll, ShuffleRound, totalTime } from '../library/LibraryView'
import { TrackTable } from '../library/TrackTable'
import { useCoverTint } from '../player/coverTint'
import { smartTracks } from './rules'
import { saveSmart, smartMenu, useSmartList } from './actions'
import { FIELD } from '../../shared/ui/Field'

const FIELD_LABEL: Record<SmartField, string> = { artist: msg('Artist'), album: msg('Album'), title: msg('Title'), genre: msg('Genre'), year: msg('Year'), tempo: msg('Tempo (BPM)'), source: msg('Source'), plays: msg('Plays'), played: msg('Last played'), rating: msg('Rating'), added: msg('Added') }
const OPS: Record<SmartField, { value: string; label: string }[]> = {
  artist: [{ value: 'has', label: msg('contains') }, { value: 'is', label: msg('is') }, { value: 'not', label: msg('doesn’t contain') }],
  album: [{ value: 'has', label: msg('contains') }, { value: 'is', label: msg('is') }, { value: 'not', label: msg('doesn’t contain') }],
  title: [{ value: 'has', label: msg('contains') }, { value: 'is', label: msg('is') }, { value: 'not', label: msg('doesn’t contain') }],
  genre: [{ value: 'has', label: msg('contains') }, { value: 'is', label: msg('is') }, { value: 'not', label: msg('doesn’t contain') }],
  year: [{ value: 'atLeast', label: msg('at least') }, { value: 'atMost', label: msg('at most') }],
  tempo: [{ value: 'atLeast', label: msg('at least') }, { value: 'atMost', label: msg('at most') }],
  source: [{ value: 'is', label: msg('is') }, { value: 'not', label: msg('isn’t') }],
  plays: [{ value: 'atLeast', label: msg('at least') }, { value: 'atMost', label: msg('at most') }],
  played: [{ value: 'within', label: msg('in the last (days)') }, { value: 'notWithin', label: msg('not in the last (days)') }],
  rating: [{ value: 'atLeast', label: msg('at least') }, { value: 'atMost', label: msg('at most') }, { value: 'none', label: msg('none yet') }],
  added: [{ value: 'last', label: msg('among the newest') }],
}
const SOURCES: { value: Source; label: string }[] = [{ value: 'youtube', label: msg('YouTube') }, { value: 'spotify', label: msg('Spotify') }, { value: 'apple', label: msg('Apple Music') }, { value: 'server', label: msg('Music server') }, { value: 'local', label: msg('Local files') }]
const SORT_LABEL: Record<SmartList['sort'], string> = { plays: msg('Most played'), recent: msg('Recently played'), rating: msg('Highest rated'), added: msg('Recently added'), title: msg('Title'), artist: msg('Artist'), random: msg('Random') }
const DEFAULT_RULE: Record<SmartField, SmartRule> = {
  artist: { field: 'artist', op: 'has', value: '' },
  album: { field: 'album', op: 'has', value: '' },
  title: { field: 'title', op: 'has', value: '' },
  genre: { field: 'genre', op: 'has', value: '' },
  year: { field: 'year', op: 'atLeast', value: '1990' },
  tempo: { field: 'tempo', op: 'atLeast', value: '120' },
  source: { field: 'source', op: 'is', value: 'youtube' },
  plays: { field: 'plays', op: 'atLeast', value: '5' },
  played: { field: 'played', op: 'within', value: '30' },
  rating: { field: 'rating', op: 'atLeast', value: '4' },
  added: { field: 'added', op: 'last', value: '50' },
}

// Rating rule values: half a star to five.
const STARS = Array.from({ length: 10 }, (_, i) => String((i + 1) / 2))


function RuleRow({ rule, onChange, onRemove }: { rule: SmartRule; onChange: (r: SmartRule) => void; onRemove: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-2">
      <select aria-label={tr('Field')} value={rule.field} onChange={(e) => onChange(DEFAULT_RULE[e.target.value as SmartField])} className={FIELD}>
        {SMART_FIELDS.map((f) => (
          <option key={f} value={f}>
            {tr(FIELD_LABEL[f])}
          </option>
        ))}
      </select>
      <select aria-label={tr('Test')} value={rule.op} onChange={(e) => onChange({ ...rule, op: e.target.value })} className={FIELD}>
        {OPS[rule.field].map((o) => (
          <option key={o.value} value={o.value}>
            {tr(o.label)}
          </option>
        ))}
      </select>
      {rule.field === 'source' ? (
        <select aria-label={tr('Value')} value={rule.value} onChange={(e) => onChange({ ...rule, value: e.target.value })} className={FIELD}>
          {SOURCES.map((o) => (
            <option key={o.value} value={o.value}>
              {tr(o.label)}
            </option>
          ))}
        </select>
      ) : rule.field === 'rating' ? (
        rule.op !== 'none' && (
          <select aria-label={tr('Value')} value={rule.value} onChange={(e) => onChange({ ...rule, value: e.target.value })} className={FIELD}>
            {STARS.map((v) => (
              <option key={v} value={v}>
                {starsText(Number(v) * 2)}
              </option>
            ))}
          </select>
        )
      ) : (
        <input aria-label={tr('Value')} value={rule.value} inputMode={['plays', 'played', 'added', 'year', 'tempo'].includes(rule.field) ? 'numeric' : undefined} onChange={(e) => onChange({ ...rule, value: e.target.value })} className={`${FIELD} w-48`} />
      )}
      <RoundButton label={tr('Remove this rule')} kind="plain" size="xs" onClick={onRemove}>
        <X size={13} />
      </RoundButton>
    </li>
  )
}

function Editor({ list }: { list: SmartList }) {
  const set = (patch: Partial<SmartList>) => saveSmart({ ...list, ...patch })
  return (
    <div className="mb-5 flex flex-col gap-4 rounded-lg border border-line bg-raised p-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs text-ink-2">{tr('Name')}</span>
        <input value={list.name} onChange={(e) => set({ name: e.target.value })} className={`${FIELD} w-80 max-w-full`} />
      </label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem]">
        <span>{tr('Songs that match')}</span>
        <Segmented label={tr('Match')} value={list.match} onChange={(match) => set({ match })} options={[{ value: 'all', label: tr('every rule') }, { value: 'any', label: tr('any rule') }]} />
      </div>
      <ul className="flex flex-col gap-2">
        {list.rules.map((r, i) => (
          <RuleRow key={i} rule={r} onChange={(nr) => set({ rules: list.rules.map((x, j) => (j === i ? nr : x)) })} onRemove={() => set({ rules: list.rules.filter((_, j) => j !== i) })} />
        ))}
      </ul>
      <Button variant="ghost" className="w-fit" onClick={() => set({ rules: [...list.rules, DEFAULT_RULE.artist] })}>
        <Plus size={14} /> {tr('Add a rule')}
      </Button>
      <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-3 text-[0.8125rem]">
        <span>{tr('Sort by')}</span>
        <select aria-label={tr('Sort by')} value={list.sort} onChange={(e) => set({ sort: e.target.value as SmartList['sort'] })} className={FIELD}>
          {(Object.keys(SORT_LABEL) as SmartList['sort'][]).map((s) => (
            <option key={s} value={s}>
              {tr(SORT_LABEL[s])}
            </option>
          ))}
        </select>
        <span>{tr('Songs at most (0 = all)')}</span>
        <input aria-label={tr('Songs at most (0 = all)')} inputMode="numeric" value={list.limit} onChange={(e) => set({ limit: Math.max(0, Math.min(10_000, Number(e.target.value.replace(/\D/g, '')) || 0)) })} className={`${FIELD} w-20`} />
      </div>
    </div>
  )
}

/** A smart playlist: its songs today, from its rules; the rules edited in place (saved as you type). */
export function SmartView({ id }: { id: string }) {
  const list = useSmartList(id)
  const { tracks, stats } = useStore(useShallow(({ tracks, stats }) => ({ tracks, stats })))
  const [editing, setEditing] = useState(false)
  const songs = useMemo(() => (list ? smartTracks(list, tracks, stats) : []), [list, tracks, stats])
  const arts = useMemo(() => coverTracks(songs.map((t) => t.id), new Map(songs.map((t) => [t.id, t])), 'playlist', 4).map(trackArt), [songs])
  const tint = useCoverTint(arts[0]?.[0])
  if (!list) return <EmptyState icon={Lightning} text={tr('This smart playlist was deleted.')} />
  const ids = songs.map((t) => t.id)
  const edit = () => setEditing((e) => !e)
  return (
    <>
      <PageHeader
        onContextMenu={onMenu(() => [...smartMenu(list, ids, edit), '-', ...tracksMenu(songs)])}
        art={(size) => (arts.length === 4 ? <CoverGrid arts={arts} size={size} /> : <Cover title={list.name} art={arts[0]} size={size} eager />)}
        tint={tint}
        kicker={tr('Smart playlist')}
        title={list.name || tr('Smart playlist')}
        sub={
          <span title={tr('Updates by itself as you add and play songs')}>
            <Facts tracks={songs}>{`${trn(songs.length, '{n} song', '{n} songs')} · ${totalTime(songs)}`}</Facts>
          </span>
        }
        actions={
          <>
            <PlayAll tracks={songs} />
            <ShuffleRound tracks={songs} />
            <Button variant={editing ? 'primary' : 'ghost'} onClick={edit}>
              <PencilSimple size={15} /> {editing ? tr('Done') : tr('Edit rules')}
            </Button>
            <RoundButton label={tr('More')} kind="plain" onClick={(e) => openMenu(e, smartMenu(list, ids))}>
              <DotsThree size={20} weight="bold" />
            </RoundButton>
          </>
        }
      />
      {editing && <Editor list={list} />}
      {songs.length ? <TrackTable tracks={songs} empty={null} /> : <EmptyState icon={Lightning} text={tr('No song matches these rules yet.')} />}
    </>
  )
}
