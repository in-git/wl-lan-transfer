import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function targetDirFromCargoConfig(configPath) {
  if (!existsSync(configPath)) return null
  const match = readFileSync(configPath, 'utf8').match(
    /^\s*target-dir\s*=\s*["']([^"']+)["']\s*$/m,
  )
  if (!match) return null
  return isAbsolute(match[1]) ? match[1] : resolve(dirname(configPath), match[1])
}

const targetDirs = [
  process.env.CARGO_TARGET_DIR && resolve(process.env.CARGO_TARGET_DIR),
  join(root, 'src-tauri', 'target'),
  targetDirFromCargoConfig(join(root, '.cargo', 'config.toml')),
  targetDirFromCargoConfig(join(homedir(), '.cargo', 'config.toml')),
].filter(Boolean)
const source = targetDirs
  .map((dir) => join(dir, 'release', 'lanlink.exe'))
  .filter((file) => existsSync(file))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
const releaseDir = join(root, 'release', 'pc')
const version = JSON.parse(
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await (await import('node:fs/promises')).readFile(join(root, 'package.json'), 'utf8'),
).version
const destination = join(releaseDir, `wenlong-lan-taransfer-${version}.exe`)

if (!source) {
  throw new Error('未找到构建产物 lanlink.exe')
}

mkdirSync(releaseDir, { recursive: true })
if (existsSync(destination)) rmSync(destination, { force: true })
copyFileSync(source, destination)
console.log(`已生成：${destination}`)
