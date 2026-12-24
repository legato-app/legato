import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { type LibraryPlaylist } from '../../shared/api'
import { sizedArt, trackArt } from '../../shared/art'
import { tr } from '../../shared/i18n/i18n'
import { onMenu } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { playlistMenu } from '../menus'
import { averageColor } from '../player/ambient'
import { bannerCovers, byIdOf, initialOf, pageOf, seedOf, wallGrid, wallSize, washOf } from './banner'

/** Playlists as banners, always (loaded with the playlist page and Home, not at launch): a wall of the playlist's covers under a colour taken from them. Covers come through the `art` scheme, nothing from the network. */

/** The covers of a playlist's wall, and what orders them. */
function useWall(p: LibraryPlaylist) {
  const ids = useStore((s) => s.orders[p.id])
  const tracks = useStore((s) => s.tracks)
  const seed = seedOf(p.id)
  const arts = useMemo(() => bannerCovers(ids, byIdOf(tracks), undefined, seed).map((t) => trackArt(t)[0]), [ids, tracks, seed])
  return { arts, seed }
}

/** The wash over a tile's wall: the first cover's colour; the name's hue until it is read, or without a cover. */
function useWash(first: string | undefined, name: string) {
  useSettings((s) => s.settings.theme)
  useSettings((s) => s.systemDark)
  const dark = useSettings.getState().current().dark
  const [rgb, setRgb] = useState<[number, number, number] | null>(null)
  useEffect(() => {
    let live = true
    setRgb(null)
    if (first) void averageColor(first).then((c) => live && setRgb(c))
    return () => {
      live = false
    }
  }, [first])
  return washOf(rgb, name, dark)
}

/**
 * The wall: rows of square covers side by side, every other row shifted by half a cover, the whole wall tilted with a little
 * perspective (mirrored in right-to-left) and made big enough to fill its box whatever the width (2 560 px included): the number
 * of columns follows the box's size. Covers repeat, shifted, when the playlist has fewer than the cells (banner.ts `wallGrid`).
 * Decorative: the name is the label. Still: nothing moves, so reduced motion has nothing to turn off.
 */
function Wall({ arts, rows, seed, fixed }: { arts: string[]; rows: number; seed: number; fixed?: { w: number; h: number } }) {
  const box = useRef<HTMLSpanElement>(null)
  const [measured, setSize] = useState({ w: 1200, h: 230 })
  const size = fixed ?? measured
  useEffect(() => {
    const e = box.current
    // A tile's size is known: no observer per tile in the carousel.
    if (!e || fixed) return
    const measure = () => setSize({ w: e.clientWidth || 1200, h: e.clientHeight || 230 })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(e)
    return () => watch.disconnect()
  }, [fixed])
  // The wall is as big as the tilt needs to cover the box's four corners (banner.ts `wallSize`); a cell is `rows` to the box's height, bigger on a very wide box so the wall stays a few hundred covers.
  const need = wallSize(size.w, size.h)
  const cell = Math.max(36, Math.ceil(size.h / rows), Math.ceil(Math.sqrt((need.w * need.h) / 300)))
  const cols = Math.ceil(need.w / cell) + 2
  const grid = useMemo(() => wallGrid(arts.length, Math.ceil(need.h / cell) + 1, cols, seed), [arts.length, need.h, cell, cols, seed])
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return (
    <span ref={box} aria-hidden className="absolute inset-0 overflow-hidden [perspective:900px]">
      <span className="absolute start-1/2 top-1/2 flex flex-col [transform-origin:center] [transform:translate(-50%,-50%)_rotateX(8deg)_rotate(-9deg)] rtl:[transform:translate(50%,-50%)_rotateX(8deg)_rotate(9deg)]" style={{ width: cols * cell }}>
        {grid.map((row, r) => (
          <span key={r} className="flex shrink-0" style={{ height: cell, marginInlineStart: r % 2 ? -cell / 2 : 0 }}>
            {row.map((i, c) => (
              <img key={c} src={sizedArt(arts[i], cell, dpr)} alt="" draggable={false} loading="lazy" decoding="async" width={cell} height={cell} className="shrink-0 object-cover" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
            ))}
          </span>
        ))}
      </span>
    </span>
  )
}

/** A tile's size (the phone's 240 px wide one shows less of the same wall). */
const TILE = { w: 280, h: 140 }

/** One tile: the wall (or, without covers, the plain wash and the name's first letter), the wash, the name in white. */
function Face({ p }: { p: LibraryPlaylist }) {
  const { arts, seed } = useWall(p)
  const wash = useWash(arts[0], p.name)
  return (
    <>
      <Wall arts={arts} rows={3} seed={seed} fixed={TILE} />
      <span aria-hidden className="absolute inset-0" style={{ background: wash }} />
      {!arts.length && (
        <span aria-hidden className="absolute inset-0 grid place-items-center text-7xl font-black text-white/20">
          {initialOf(p.name)}
        </span>
      )}
      <span className="absolute inset-0 grid place-items-center px-5 text-center">
        <span className="line-clamp-2 text-xl font-bold break-words text-white [text-shadow:0_1px_8px_rgb(0_0_0/0.55)]">{p.name}</span>
      </span>
    </>
  )
}

/** "Browse your playlists": tiles in a row that snaps, arrows over both ends (a finger swipes), a dot for each page. */
export function BannerCarousel({ playlists, open }: { playlists: LibraryPlaylist[]; open: (p: LibraryPlaylist) => void }) {
  const list = useRef<HTMLUListElement>(null)
  const [at, setAt] = useState({ page: 0, pages: 1 })
  useEffect(() => {
    const e = list.current
    if (!e) return
    const measure = () => setAt(pageOf(e.scrollLeft, e.clientWidth, e.scrollWidth))
    measure()
    e.addEventListener('scroll', measure, { passive: true })
    const watch = new ResizeObserver(measure)
    watch.observe(e)
    return () => {
      e.removeEventListener('scroll', measure)
      watch.disconnect()
    }
  }, [playlists.length])
  const move = (page: number) => {
    const e = list.current
    if (!e) return
    const sign = getComputedStyle(e).direction === 'rtl' ? -1 : 1
    e.scrollTo({ left: sign * page * e.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  return (
    <div className="flex flex-col gap-2.5">
      <div className="relative">
        <RoundButton label={tr('Show previous playlists')} kind="soft" className="absolute start-2 top-1/2 z-10 -translate-y-1/2 disabled:invisible phone:hidden" disabled={at.page === 0} onClick={() => move(at.page - 1)}>
          <CaretLeft size={18} className="rtl:rotate-180" />
        </RoundButton>
        <ul ref={list} className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth py-1 motion-reduce:scroll-auto">
          {playlists.map((p) => (
            <li key={p.id} onContextMenu={onMenu(() => playlistMenu(p))} className="shrink-0 snap-start">
              <button onClick={() => open(p)} aria-label={p.name} className="group relative block h-[140px] w-[280px] overflow-hidden rounded-lg bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink phone:w-[240px]">
                <Face p={p} />
              </button>
            </li>
          ))}
        </ul>
        <RoundButton label={tr('Show next playlists')} kind="soft" className="absolute end-2 top-1/2 z-10 -translate-y-1/2 disabled:invisible phone:hidden" disabled={at.page >= at.pages - 1} onClick={() => move(at.page + 1)}>
          <CaretRight size={18} className="rtl:rotate-180" />
        </RoundButton>
      </div>
      {at.pages > 1 && (
        <div role="group" aria-label={tr('Pages')} className="flex justify-center gap-1.5">
          {Array.from({ length: at.pages }, (_, i) => (
            <button key={i} aria-label={tr('Page {n} of {total}', { n: i + 1, total: at.pages })} aria-current={i === at.page ? 'true' : undefined} onClick={() => move(i)} className={`size-2 rounded-full transition ${i === at.page ? 'bg-ink' : 'bg-line hover:bg-ink-3'}`} />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * What a playlist page's band is drawn on (PageHeader `backdrop`): the wall of its covers as a watermark in the band's tint,
 * fading out towards the words, mirrored in right-to-left. Faint enough for every band's text to keep the same ink.
 */
export function PlaylistBackdrop({ p }: { p: LibraryPlaylist }) {
  const { arts, seed } = useWall(p)
  return (
    <span className="absolute inset-0 opacity-12 [mask-image:linear-gradient(to_left,#000,transparent_78%)] rtl:[mask-image:linear-gradient(to_right,#000,transparent_78%)]">
      <Wall arts={arts} rows={4} seed={seed} />
    </span>
  )
}
