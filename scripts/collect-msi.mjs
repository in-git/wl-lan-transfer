import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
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
  const value = match[1]
  // cargo 语义：相对路径以配置文件所在目录的上一级为基准
  return isAbsolute(value) ? value : resolve(dirname(dirname(configPath)), value)
}

const cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo')
const targetDirs = [
  process.env.CARGO_TARGET_DIR && resolve(process.env.CARGO_TARGET_DIR),
  targetDirFromCargoConfig(join(root, '.cargo', 'config.toml')),
  targetDirFromCargoConfig(join(cargoHome, 'config.toml')),
  targetDirFromCargoConfig(join(cargoHome, 'config')),
  join(root, 'src-tauri', 'target'),
].filter(Boolean)

// tauri build --bundles msi 的产物目录
const bundleDirs = targetDirs
  .map((dir) => join(dir, 'release', 'bundle', 'msi'))
  .filter((dir) => existsSync(dir))

const candidates = bundleDirs
  .flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.msi'))
      .map((name) => join(dir, name)),
  )
  .filter((file) => existsSync(file))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)

if (candidates.length === 0) {
  throw new Error('未找到 MSI 产物，请先执行 npm run build:msi')
}

const releaseDir = join(root, 'release', 'pc')
mkdirSync(releaseDir, { recursive: true })

// 只取最新一个，避免把历史安装包一起复制
const source = candidates[0]
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const arch = source.match(/_(x64|arm64|x86|ia32)_[^\\/]+\.msi$/i)?.[1] ?? 'x64'
const destination = join(releaseDir, `wenlong-file-transfer-${version}-${arch}.msi`)
if (existsSync(destination)) rmSync(destination, { force: true })
copyFileSync(source, destination)
console.log(`已生成：${destination}`)
