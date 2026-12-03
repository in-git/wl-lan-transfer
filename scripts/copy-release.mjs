import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(process.env.CARGO_TARGET_DIR)
  : join(root, 'src-tauri', 'target')
const source = join(targetDir, 'release', 'lanlink.exe')
const releaseDir = join(root, 'release', 'pc')
const version = JSON.parse(
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await (await import('node:fs/promises')).readFile(join(root, 'package.json'), 'utf8'),
).version
const destination = join(releaseDir, `wenlong-lan-taransfer-${version}.exe`)

if (!existsSync(source)) {
  throw new Error(`未找到构建产物：${source}`)
}

mkdirSync(releaseDir, { recursive: true })
if (existsSync(destination)) rmSync(destination, { force: true })
copyFileSync(source, destination)
console.log(`已生成：${destination}`)
