import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../app/store'
import { type LibraryPlaylist } from '../../shared/api'
import { sizedArt, trackArt } from '../../shared/art'
import { bannerCovers, byIdOf, seedOf, wallGrid, wallSize } from './banner'

/** A playlist as a banner (loaded with its page, not at launch): a wall of its covers. Covers come through the `art` scheme, nothing from the network. */

/** The covers of a playlist's wall, and what orders them. */
function useWall(p: LibraryPlaylist) {
  const ids = useStore((s) => s.orders[p.id])
  const tracks = useStore((s) => s.tracks)
  const seed = seedOf(p.id)
  const arts = useMemo(() => bannerCovers(ids, byIdOf(tracks), undefined, seed).map((t) => trackArt(t)[0]), [ids, tracks, seed])
  return { arts, seed }
}

/**
 * The wall: rows of square covers side by side, every other row shifted by half a cover, the whole wall tilted with a little
 * perspective (mirrored in right-to-left) and made big enough to fill its box whatever the width (2 560 px included): the number
 * of columns follows the box's size. Covers repeat, shifted, when the playlist has fewer than the cells (banner.ts `wallGrid`).
 * Decorative. Still: nothing moves, so reduced motion has nothing to turn off.
 */
function Wall({ arts, rows, seed }: { arts: string[]; rows: number; seed: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const [size, setSize] = useState({ w: 1200, h: 230 })
  useEffect(() => {
    const e = box.current
    if (!e) return
    const measure = () => setSize({ w: e.clientWidth || 1200, h: e.clientHeight || 230 })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(e)
    return () => watch.disconnect()
  }, [])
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
