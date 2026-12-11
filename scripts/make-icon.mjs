// 以 assets/logo.png 为源，生成 PC（Tauri）、Android 与官网所需的全部图标。
// 用法：npm run icons
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const masterPath = join(root, 'assets', 'logo.png')
const iconsDir = join(root, 'src-tauri', 'icons')
const androidRes = join(root, 'android-google', 'app', 'src', 'main', 'res')
const webAssets = join(root, 'home-page', 'assets')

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

// 只支持 8 位、非隔行的 RGB / RGBA PNG，足够处理设计稿导出的源图
function decodePng(buffer) {
  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idat = []
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos)
    const type = buffer.toString('ascii', pos + 4, pos + 8)
    const data = buffer.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      if (data[12] !== 0) throw new Error('暂不支持隔行 PNG')
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + length
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`暂不支持该 PNG（位深 ${bitDepth}，颜色类型 ${colorType}）`)
  }

  const channels = colorType === 6 ? 4 : 3
  const stride = width * channels
  const raw = inflateSync(Buffer.concat(idat))
  const line = Buffer.alloc(stride)
  const prev = Buffer.alloc(stride)
  const out = Buffer.alloc(width * height * 4)

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    raw.copy(line, 0, y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? line[i - channels] : 0
      const up = prev[i]
      const upLeft = i >= channels ? prev[i - channels] : 0
      let value = line[i]
      if (filter === 1) value += left
      else if (filter === 2) value += up
      else if (filter === 3) value += (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else if (filter !== 0) {
        throw new Error(`未知 PNG 过滤器：${filter}`)
      }
      line[i] = value & 0xff
    }
    line.copy(prev)
    for (let x = 0; x < width; x += 1) {
      const src = x * channels
      const dst = (y * width + x) * 4
      out[dst] = line[src]
      out[dst + 1] = line[src + 1]
      out[dst + 2] = line[src + 2]
      out[dst + 3] = channels === 4 ? line[src + 3] : 255
    }
  }

  return { width, height, data: out }
}

function encodePng({ width, height, data }) {
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1)
    raw[rowStart] = 0
    data.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// 面积平均缩放（先乘 alpha，避免透明边缘发黑）
function resize(image, size) {
  const { width, height, data } = image
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    const y0 = Math.floor((y * height) / size)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / size))
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor((x * width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / size))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * width + sx) * 4
          const alpha = data[i + 3] / 255
          r += data[i] * alpha
          g += data[i + 1] * alpha
          b += data[i + 2] * alpha
          a += alpha
          count += 1
        }
      }
      const dst = (y * size + x) * 4
      if (a > 0) {
        out[dst] = Math.round(r / a)
        out[dst + 1] = Math.round(g / a)
        out[dst + 2] = Math.round(b / a)
        out[dst + 3] = Math.round((a / count) * 255)
      }
    }
  }
  return { width: size, height: size, data: out }
}

// 从源图背景像素拟合 45° 线性渐变，得到任意位置的底色
function fitGradient(image) {
  const { width, height, data } = image
  const step = Math.max(1, Math.floor(width / 512))
  let n = 0
  let sumT = 0
  let sumT2 = 0
  const sumC = [0, 0, 0]
  const sumTC = [0, 0, 0]
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 250) continue
      if (Math.min(data[i], data[i + 1], data[i + 2]) > 120) continue
      const t = (x + y) / (2 * (width - 1))
      n += 1
      sumT += t
      sumT2 += t * t
      for (let c = 0; c < 3; c += 1) {
        sumC[c] += data[i + c]
        sumTC[c] += t * data[i + c]
      }
    }
  }
  if (n === 0) throw new Error('源图中未找到背景像素')
  const meanT = sumT / n
  const denom = sumT2 - n * meanT * meanT
  const slope = [0, 0, 0]
  const intercept = [0, 0, 0]
  for (let c = 0; c < 3; c += 1) {
    slope[c] = denom === 0 ? 0 : (sumTC[c] - n * meanT * (sumC[c] / n)) / denom
    intercept[c] = sumC[c] / n - slope[c] * meanT
  }
  return (t) =>
    [0, 1, 2].map((c) => Math.max(0, Math.min(255, Math.round(intercept[c] + slope[c] * t))))
}

function renderBackground(size, colorAt) {
  const data = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = colorAt((x + y) / (2 * (size - 1)))
      const i = (y * size + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
  return { width: size, height: size, data }
}

// 用渐变模型还原白色箭头的覆盖度，得到 Android 自适应图标前景 / 单色图层
function renderForeground(image, colorAt) {
  const { width, height, data } = image
  const out = Buffer.alloc(width * height * 4)
  const coverage = new Float32Array(width * height)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const sourceAlpha = data[i + 3] / 255
      if (sourceAlpha === 0) continue
      const base = colorAt((x + y) / (2 * (width - 1)))
      let value = 0
      for (let c = 0; c < 3; c += 1) {
        const room = 255 - base[c]
        value += room <= 0 ? 0 : (data[i + c] - base[c]) / room
      }
      value = Math.max(0, Math.min(1, value / 3)) * sourceAlpha
      coverage[y * width + x] = value
      if (value >= 0.5) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) throw new Error('源图中未找到箭头图形')

  // 去掉渐变拟合误差造成的底色残影，只保留箭头本体
  const pad = Math.round(width * 0.01)
  minX = Math.max(0, minX - pad)
  minY = Math.max(0, minY - pad)
  maxX = Math.min(width - 1, maxX + pad)
  maxY = Math.min(height - 1, maxY + pad)

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const value = coverage[y * width + x]
      if (value <= 0) continue
      const alpha = Math.max(0, Math.min(1, (value - 0.18) / 0.42))
      if (alpha <= 0) continue
      const i = (y * width + x) * 4
      out[i] = 255
      out[i + 1] = 255
      out[i + 2] = 255
      out[i + 3] = Math.round(alpha * 255)
    }
  }
  return { width, height, data: out }
}

function writePng(path, image) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, encodePng(image))
  console.log(`已生成 ${path.slice(root.length + 1)} (${image.width}×${image.height})`)
}

function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    const src = join(from, name)
    const dst = join(to, name)
    if (statSync(src).isDirectory()) copyTree(src, dst)
    else copyFileSync(src, dst)
  }
}

// 逐文件清理目录（避免直接递归删除整个目录）
function clearDir(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const target = join(dir, name)
    if (statSync(target).isDirectory()) clearDir(target)
    else rmSync(target, { force: true })
  }
  rmdirSync(dir)
}

// 多尺寸 ICO（内嵌 PNG），用于网站 favicon
function encodeIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const blobs = images.map((image) => encodePng(image))
  const entries = []
  let offset = 6 + 16 * images.length
  images.forEach((image, index) => {
    const entry = Buffer.alloc(16)
    entry[0] = image.width >= 256 ? 0 : image.width
    entry[1] = image.height >= 256 ? 0 : image.height
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(blobs[index].length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += blobs[index].length
    entries.push(entry)
  })
  return Buffer.concat([header, ...entries, ...blobs])
}

const master = decodePng(readFileSync(masterPath))
const colorAt = fitGradient(master)
console.log(`源图 ${master.width}×${master.height}，渐变端点 ${colorAt(0)} → ${colorAt(1)}`)

writePng(join(root, 'assets', 'icon.png'), resize(master, 1024))
writePng(join(root, 'assets', 'icon-bg.png'), renderBackground(1024, colorAt))
writePng(join(root, 'assets', 'icon-fg.png'), renderForeground(master, colorAt))
writePng(join(root, 'assets', 'icon-monochrome.png'), renderForeground(master, colorAt))

const manifestPath = join(root, 'assets', 'icon-manifest.json')
writeFileSync(
  manifestPath,
  `${JSON.stringify(
    {
      default: 'icon.png',
      bg_color: '#1f86e0',
      android_bg: 'icon-bg.png',
      android_fg: 'icon-fg.png',
      android_fg_scale: 100,
      android_monochrome: 'icon-monochrome.png',
    },
    null,
    2,
  )}\n`,
)

// 清空旧图标后，用 Tauri 官方命令生成 PC（含 Windows ico / macOS icns）与 Android 资源
const tauriCli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
if (!existsSync(tauriCli)) throw new Error('未找到 @tauri-apps/cli，请先执行 npm install')
clearDir(iconsDir)
execFileSync(process.execPath, [tauriCli, 'icon', manifestPath, '-o', iconsDir], {
  cwd: root,
  stdio: 'inherit',
})

// 同步到 Android 工程，并清掉旧的 drawable 版图标
const androidIcons = join(iconsDir, 'android')
for (const name of readdirSync(androidRes)) {
  if (name.startsWith('mipmap')) clearDir(join(androidRes, name))
}
for (const name of [
  'ic_launcher_background.xml',
  'ic_launcher_foreground.xml',
  'ic_launcher_monochrome.png',
  'img_app_icon_fg.png',
]) {
  rmSync(join(androidRes, 'drawable', name), { force: true })
}
rmSync(join(androidRes, 'values', 'ic_launcher_background.xml'), { force: true })
copyTree(androidIcons, androidRes)

const adaptivePath = join(androidRes, 'mipmap-anydpi-v26', 'ic_launcher.xml')
if (existsSync(adaptivePath)) {
  writeFileSync(
    join(androidRes, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'),
    readFileSync(adaptivePath, 'utf8'),
  )
}

// 官网图标
writePng(join(webAssets, 'logo.png'), resize(master, 96))
writePng(join(webAssets, 'icon-192.png'), resize(master, 192))
writePng(join(webAssets, 'apple-touch-icon.png'), resize(master, 180))
writeFileSync(
  join(webAssets, 'favicon.ico'),
  encodeIco([16, 32, 48].map((size) => resize(master, size))),
)
console.log(`已生成 ${join(webAssets, 'favicon.ico').slice(root.length + 1)} (16/32/48)`)

console.log('图标生成完成：PC / Android / 官网')
