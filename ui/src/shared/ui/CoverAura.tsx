import { useEffect, useState } from 'react'
import { sizedArt } from '../art'
import { AURA_INK, auraOf, mixedColours } from '../aura'
import { rememberedColors, type Rgb } from '../coverColors'

// From this size the playlist's name fits on its aura.
const NAMED_FROM = 120

/** The colours of the first of a song's pictures that can be read; none when none can. */
async function readFirst(pictures: string[]): Promise<Rgb[]> {
  for (const picture of pictures) {
    const colours = await rememberedColors.read(picture)
    if (colours) return colours
  }
  return []
}

/** Each cover's colours, once read: straight away for covers already seen. */
function useCoverColours(arts: string[][]): Rgb[][] | undefined {
  const covers = arts.map((pictures) => pictures.map((picture) => sizedArt(picture, 24)))
  const key = JSON.stringify(covers)
  const known = covers.map((pictures) => pictures.map(rememberedColors.get).find((colours) => colours))
  const complete = known.every((colours) => colours !== undefined)
  const [read, setRead] = useState<{ key: string; covers: Rgb[][] }>()
  useEffect(() => {
    if (complete) return
    let gone = false
    void Promise.all((JSON.parse(key) as string[][]).map(readFirst)).then((covers) => {
      if (!gone) setRead({ key, covers })
    })
    return () => {
      gone = true
    }
  }, [key, complete])
  if (complete) return known as Rgb[][]
  return read?.key === key ? read.covers : undefined
}

/** A soft gradient of the first four covers' colours, with the playlist's name on the large one. */
export function CoverAura({ arts, name, size, className = '' }: { arts: string[][]; name: string; size: number; className?: string }) {
  const colours = useCoverColours(arts.slice(0, 4))
  // Until the covers are read, the name's own colours.
  const {
    stops: [first, middle, last = first],
    ink,
  } = auraOf(mixedColours(colours ?? []), name)
  const background = { backgroundColor: middle, backgroundImage: `radial-gradient(circle at 0% 0%, ${first}, transparent 65%), radial-gradient(circle at 100% 100%, ${last}, transparent 65%)` }
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center overflow-hidden rounded-cover border border-line-soft px-3 ${className}`} style={{ width: size, height: size, ...background }}>
      {size >= NAMED_FROM && (
        <span dir="auto" className="line-clamp-2 text-center font-semibold leading-tight break-words" style={{ color: AURA_INK[ink], fontSize: Math.round(size / 10) }}>
          {name}
        </span>
      )}
    </span>
  )
}
