// The recap story's grain, ui/src/features/stats/assets/grain.png: 200 × 200 black and white specks, alpha up to 0.14
// (GRAIN_ALPHA, recapPalette.ts). Seeded: the same file every run.  node scripts/recap-grain.mjs
import { Buffer } from 'node:buffer'
import { writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'

const SIZE = 200
const MOST_ALPHA = Math.floor(0.14 * 255)

let seed = 2026
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647

/** A PNG chunk: length, type, data, checksum. */
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

const header = Buffer.alloc(13)
header.writeUInt32BE(SIZE, 0)
header.writeUInt32BE(SIZE, 4)
// 8 bits a channel, grey and alpha.
header.set([8, 4, 0, 0, 0], 8)

// Each row is led by its filter byte, left at 0 (none).
const rows = Buffer.alloc(SIZE * (1 + SIZE * 2))
for (let y = 0; y < SIZE; y++)
  for (let x = 0; x < SIZE; x++) {
    const at = y * (1 + SIZE * 2) + 1 + x * 2
    rows[at] = random() < 0.5 ? 0 : 255
    rows[at + 1] = Math.floor(random() * (MOST_ALPHA + 1))
  }

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const png = Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
writeFileSync(new URL('../ui/src/features/stats/assets/grain.png', import.meta.url), png)
