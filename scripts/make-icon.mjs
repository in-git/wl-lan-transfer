// 生成应用图标源文件 assets/icon.png（不依赖第三方库）
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 1024
const SS = 2
const W = SIZE * SS

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([length, typeBuf, data, crcBuf])
}

function insideRounded(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  const dx = x - cx
  const dy = y - cy
  return dx * dx + dy * dy <= r * r
}

function upArrow(x, y, cx, top, bottom) {
  const shaftHalf = 37
  if (x >= cx - shaftHalf && x <= cx + shaftHalf && y >= top + 128 && y <= bottom) return true
  const headBase = top + 150
  const half = 120
  if (y >= top && y <= headBase) {
    const t = (y - top) / (headBase - top)
    return Math.abs(x - cx) <= half * t
  }
  return false
}

function downArrow(x, y, cx, top, bottom) {
  const shaftHalf = 37
  if (x >= cx - shaftHalf && x <= cx + shaftHalf && y >= top && y <= bottom - 128) return true
  const headTop = bottom - 150
  const half = 120
  if (y >= headTop && y <= bottom) {
    const t = (bottom - y) / (bottom - headTop)
    return Math.abs(x - cx) <= half * t
  }
  return false
}

function sampleColor(x, y) {
  // 背景圆角方块
  if (insideRounded(x, y, 46, 46, W - 46, W - 46, 216)) {
    // 白色双向箭头
    if (upArrow(x, y, 396, 206, 706) || downArrow(x, y, 628, 318, 818)) {
      return [255, 255, 255, 255]
    }
    const t = (x + y) / (2 * W)
    return [
      Math.round(0x2f + (0x06 - 0x2f) * t),
      Math.round(0x7b + (0xb6 - 0x7b) * t),
      Math.round(0xff + (0xd4 - 0xff) * t),
      255,
    ]
  }
  return [0, 0, 0, 0]
}

const pixels = Buffer.alloc(SIZE * SIZE * 4)
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let sy = 0; sy < SS; sy += 1) {
      for (let sx = 0; sx < SS; sx += 1) {
        const [cr, cg, cb, ca] = sampleColor(x * SS + sx, y * SS + sy)
        r += cr * ca
        g += cg * ca
        b += cb * ca
        a += ca
      }
    }
    const index = (y * SIZE + x) * 4
    if (a > 0) {
      pixels[index] = Math.round(r / a)
      pixels[index + 1] = Math.round(g / a)
      pixels[index + 2] = Math.round(b / a)
      pixels[index + 3] = Math.round(a / (SS * SS))
    }
  }
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1))
for (let y = 0; y < SIZE; y += 1) {
  const rowStart = y * (SIZE * 4 + 1)
  raw[rowStart] = 0
  pixels.copy(raw, rowStart + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6
ihdr[10] = 0
ihdr[11] = 0
ihdr[12] = 0

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])

const here = dirname(fileURLToPath(import.meta.url))
const outDir = resolve(here, '..', 'assets')
mkdirSync(outDir, { recursive: true })
const outFile = resolve(outDir, 'icon.png')
writeFileSync(outFile, png)
console.log(`icon written to ${outFile}`)
