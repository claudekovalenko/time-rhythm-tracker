/**
 * Generates the PWA icon set with no image dependencies: rasterizes a few
 * analytic shapes into RGBA, then deflates that into a minimal PNG.
 *
 *   node scripts/make-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { Buffer } from 'node:buffer'

const BG = [0x1a, 0x1a, 0x19]
const RING = [0x39, 0x87, 0xe5]
const DOT = [0xe6, 0x67, 0x67]
const TICK = [0xc3, 0xc2, 0xb7]

function crc32(buf) {
  let c
  const table = crc32.table ?? (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  }))
  let crc = 0xffffffff
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8      // bit depth
  ihdr[9] = 6      // colour type: RGBA
  // 10-12: compression, filter, interlace all 0

  // One filter byte (0 = None) per scanline.
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Coverage of a pixel by a shape, sampled 3x3 for cheap antialiasing. */
function coverage(x, y, test) {
  let hits = 0
  for (let sy = 0; sy < 3; sy++) {
    for (let sx = 0; sx < 3; sx++) {
      if (test(x + (sx + 0.5) / 3, y + (sy + 0.5) / 3)) hits++
    }
  }
  return hits / 9
}

function blend(dst, i, color, alpha) {
  if (alpha <= 0) return
  for (let c = 0; c < 3; c++) dst[i + c] = Math.round(dst[i + c] * (1 - alpha) + color[c] * alpha)
  dst[i + 3] = 255
}

/**
 * A clock ring with an open sector — time being accounted for — and a record
 * dot at the centre. `inset` shrinks the artwork for the maskable safe zone.
 */
function drawIcon(size, inset) {
  const px = Buffer.alloc(size * size * 4)
  for (let i = 0; i < px.length; i += 4) {
    px[i] = BG[0]; px[i + 1] = BG[1]; px[i + 2] = BG[2]; px[i + 3] = 255
  }

  const cx = size / 2
  const cy = size / 2
  const art = size * (1 - inset)
  const ringOuter = art * 0.42
  const ringInner = art * 0.33
  const dotR = art * 0.15
  const tickOuter = art * 0.30
  const tickInner = art * 0.12

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4

      // Ring, with a gap from 12 o'clock to about 2 o'clock.
      blend(px, i, RING, coverage(x, y, (sx, sy) => {
        const dx = sx - cx
        const dy = sy - cy
        const r = Math.hypot(dx, dy)
        if (r < ringInner || r > ringOuter) return false
        const angle = (Math.atan2(dy, dx) + Math.PI * 2.5) % (Math.PI * 2) // 0 at 12 o'clock
        return angle > Math.PI / 3
      }))

      // Hour hand pointing at roughly 1 o'clock, into the ring's gap.
      blend(px, i, TICK, coverage(x, y, (sx, sy) => {
        const dx = sx - cx
        const dy = sy - cy
        const r = Math.hypot(dx, dy)
        if (r < tickInner || r > tickOuter) return false
        const angle = (Math.atan2(dy, dx) + Math.PI * 2.5) % (Math.PI * 2)
        return Math.abs(angle - Math.PI / 6) < 0.16
      }))

      // Record dot.
      blend(px, i, DOT, coverage(x, y, (sx, sy) => Math.hypot(sx - cx, sy - cy) <= dotR))
    }
  }
  return png(size, size, px)
}

mkdirSync('public', { recursive: true })
const targets = [
  ['public/icon-192.png', 192, 0.14],
  ['public/icon-512.png', 512, 0.14],
  // Maskable icons are cropped to a circle on some launchers: keep the art
  // inside the middle 80%.
  ['public/icon-512-maskable.png', 512, 0.3],
  ['public/apple-touch-icon.png', 180, 0.14],
]
for (const [path, size, inset] of targets) {
  writeFileSync(path, drawIcon(size, inset))
  console.log(`wrote ${path} (${size}x${size})`)
}
