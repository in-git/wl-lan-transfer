#!/usr/bin/env node
/**
 * 将 tauri build --no-bundle 产出的 lanlink.exe 组装成可提交 Microsoft Store 的 MSIX。
 *
 * 用法：
 *   MSIX_IDENTITY_NAME="12345Publisher.WenlongFileTransfer" \
 *   MSIX_PUBLISHER="CN=你的发布者标识" \
 *   MSIX_PUBLISHER_DISPLAY_NAME="文龙" \
 *   node scripts/msix-pack.mjs
 *
 * 可选：
 *   --exe <path>      指定 lanlink.exe
 *   --out <dir>       指定输出目录，默认 packaging/msix/out
 *   --layout-only     只生成 layout 目录，不调用 makeappx
 *
 * 注意：本脚本只打包，不执行 tauri build；商店包由 Store 重新签名。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)

function arg(name) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : null
}

function fail(message) {
  console.error(`\n[msix] ${message}\n`)
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = String(pkg.version || '').trim()
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  fail(`package.json version 必须是 x.y.z，当前为 "${version}"`)
}
// Microsoft Store 保留第四段，必须为 0；每次提交只能更高。
const msixVersion = `${version}.0`

const identityName = (process.env.MSIX_IDENTITY_NAME || '').trim()
const publisher = (process.env.MSIX_PUBLISHER || '').trim()
const publisherDisplayName = (process.env.MSIX_PUBLISHER_DISPLAY_NAME || '').trim()
const arch = (process.env.MSIX_ARCH || 'x64').trim()

if (!identityName || !publisher || !publisherDisplayName) {
  fail(
    [
      '缺少 Partner Center 身份字段。请先在产品管理 → 产品标识中复制：',
      '  MSIX_IDENTITY_NAME        = Package/Identity/Name',
      '  MSIX_PUBLISHER            = Package/Identity/Publisher（CN=...）',
      '  MSIX_PUBLISHER_DISPLAY_NAME = Publisher display name',
      '',
      '示例：',
      '  MSIX_IDENTITY_NAME="12345Publisher.WenlongFileTransfer" \\',
      '  MSIX_PUBLISHER="CN=ABCDEF12-3456-7890-ABCD-EF1234567890" \\',
      '  MSIX_PUBLISHER_DISPLAY_NAME="文龙" \\',
      '  node scripts/msix-pack.mjs',
    ].join('\n'),
  )
}

if (!['x64', 'arm64', 'x86'].includes(arch)) {
  fail(`MSIX_ARCH 只能是 x64 / arm64 / x86，当前为 "${arch}"`)
}

function cargoTargetDir() {
  const configPath = join(root, '.cargo', 'config.toml')
  if (existsSync(configPath)) {
    const match = readFileSync(configPath, 'utf8').match(
      /^\s*target-dir\s*=\s*["']([^"']+)["']\s*$/m,
    )
    if (match) {
      const value = match[1]
      return isAbsolute(value) ? value : resolve(root, value)
    }
  }
  return join(root, 'src-tauri', 'target')
}

function findExe() {
  const explicit = arg('--exe')
  const candidates = [
    explicit && resolve(explicit),
    join(root, 'release', 'pc', `wenlong-file-transfer-${version}.exe`),
    join(cargoTargetDir(), 'release', 'lanlink.exe'),
    join(root, 'src-tauri', 'target', 'release', 'lanlink.exe'),
  ].filter(Boolean)
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) {
    fail(
      [
        '找不到 lanlink.exe。请先执行（仅在你确认要打包时）：',
        '  npm run tauri build -- --no-bundle',
        '或显式传入：',
        '  node scripts/msix-pack.mjs --exe <path-to-lanlink.exe>',
      ].join('\n'),
    )
  }
  return found
}

function findMakeAppx() {
  if (process.env.MAKEAPPX) {
    if (!existsSync(process.env.MAKEAPPX)) fail(`MAKEAPPX 不存在：${process.env.MAKEAPPX}`)
    return process.env.MAKEAPPX
  }
  const kitRoot = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin'
  if (!existsSync(kitRoot)) fail('未找到 Windows SDK，请安装 Windows 10/11 SDK')
  const versions = readdirSync(kitRoot)
    .filter((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => {
      const pa = a.split('.').map(Number)
      const pb = b.split('.').map(Number)
      for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i]
      return 0
    })
  for (const v of versions) {
    const candidate = join(kitRoot, v, 'x64', 'makeappx.exe')
    if (existsSync(candidate)) return candidate
  }
  fail('未找到 makeappx.exe，请确认已安装 Windows SDK 的打包工具')
}

function escapeXml(value) {
  return value.replace(/[<>&"']/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[ch])
}

const exe = findExe()
const templatePath = join(root, 'packaging', 'msix', 'AppxManifest.xml.template')
const assetsDir = join(root, 'packaging', 'msix', 'Assets')
if (!existsSync(templatePath)) fail('缺少 packaging/msix/AppxManifest.xml.template')
if (!existsSync(assetsDir)) fail('缺少 packaging/msix/Assets')

const layoutDir = join(root, 'packaging', 'msix', 'layout')
const outDir = arg('--out') ? resolve(arg('--out')) : join(root, 'packaging', 'msix', 'out')

rmSync(layoutDir, { recursive: true, force: true })
mkdirSync(layoutDir, { recursive: true })
mkdirSync(outDir, { recursive: true })
cpSync(assetsDir, join(layoutDir, 'Assets'), { recursive: true })
cpSync(exe, join(layoutDir, 'lanlink.exe'))

const manifest = readFileSync(templatePath, 'utf8')
  .replaceAll('{{IDENTITY_NAME}}', escapeXml(identityName))
  .replaceAll('{{PUBLISHER}}', escapeXml(publisher))
  .replaceAll('{{PUBLISHER_DISPLAY_NAME}}', escapeXml(publisherDisplayName))
  .replaceAll('{{VERSION}}', msixVersion)
  .replaceAll('{{ARCH}}', arch)
writeFileSync(join(layoutDir, 'AppxManifest.xml'), manifest, 'utf8')

console.log(`[msix] exe      : ${exe}`)
console.log(`[msix] identity : ${identityName}`)
console.log(`[msix] version  : ${msixVersion} (${arch})`)
console.log(`[msix] layout   : ${layoutDir}`)

if (args.includes('--layout-only')) {
  console.log('[msix] 已完成 layout；可用 Add-AppxPackage -Register 做本地测试。')
  process.exit(0)
}

const makeappx = findMakeAppx()
const outFile = join(outDir, `wenlong-file-transfer-${version}-${arch}.msix`)
const result = spawnSync(makeappx, ['pack', '/d', layoutDir, '/p', outFile, '/o'], {
  stdio: 'inherit',
  windowsHide: true,
})
if (result.status !== 0) fail(`makeappx 打包失败，退出码 ${result.status}`)
console.log(`\n[msix] 已生成：${outFile}`)
console.log('[msix] 下一步：Partner Center → 提交 → 程序包，上传该 .msix。')
console.log('[msix] 本包不需要签名；商店认证后会使用 Microsoft 证书重签。')
