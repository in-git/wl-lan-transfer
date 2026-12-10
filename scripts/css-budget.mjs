/**
 * CSS 体积门禁：只许降，不许升。
 *
 * 统计入口样式文件及其递归 @import 的本地 css 文件总行数，
 * 与 scripts/css-baseline.json 中的基线比较，超出则退出码 1。
 *
 * 用法：
 *   node scripts/css-budget.mjs           仅检查
 *   node scripts/css-budget.mjs --update  以当前体积重设基线（仅在有意减少后使用）
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = resolve(root, 'scripts/css-baseline.json')

// 入口：拆分完成后为 src/styles/index.css，当前为 src/styles.css
const entry = ['src/styles/index.css', 'src/styles.css']
  .map((p) => resolve(root, p))
  .find((p) => existsSync(p))

if (!entry) {
  console.error('[css-budget] 找不到样式入口 src/styles/index.css 或 src/styles.css')
  process.exit(1)
}

const visited = new Set()
const files = []

/** 只跟进相对路径的 @import，忽略 tailwindcss 等包名 */
function collect(file) {
  if (visited.has(file) || !existsSync(file)) return
  visited.add(file)
  const text = readFileSync(file, 'utf8')
  // 与 wc -l 一致：末尾换行不额外计一行，拆分多文件后总量才不会虚增
  const lines = (text.match(/\n/g)?.length ?? 0) + (text.endsWith('\n') || text === '' ? 0 : 1)
  files.push({ file, lines })

  const re = /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g
  for (const m of text.matchAll(re)) {
    const spec = m[1]
    if (!spec.startsWith('.')) continue
    const next = resolve(dirname(file), spec)
    if (next.endsWith('.css')) collect(next)
  }
}

collect(entry)

const total = files.reduce((sum, f) => sum + f.lines, 0)
const biggest = [...files].sort((a, b) => b.lines - a.lines).slice(0, 5)

const update = process.argv.includes('--update')
const baseline = existsSync(baselinePath)
  ? JSON.parse(readFileSync(baselinePath, 'utf8'))
  : null

console.log(`[css-budget] 入口 ${entry.replace(root + '\\', '').replace(root + '/', '')}`)
console.log(`[css-budget] 文件 ${files.length} 个，合计 ${total} 行`)
for (const f of biggest) {
  console.log(`  ${String(f.lines).padStart(6)}  ${f.file.replace(root + '\\', '').replace(root + '/', '')}`)
}

if (update || !baseline) {
  writeFileSync(
    baselinePath,
    JSON.stringify({ total, updatedAt: new Date().toISOString().slice(0, 10) }, null, 2) + '\n',
    'utf8',
  )
  console.log(`[css-budget] 基线已写入 ${total} 行`)
  process.exit(0)
}

const limit = baseline.total
if (total > limit) {
  console.error(`[css-budget] 超出基线：当前 ${total} 行 > 基线 ${limit} 行，多出 ${total - limit} 行`)
  console.error('[css-budget] 请复用已有类或删旧样式；确属必要的减少后可用 --update 收紧基线。')
  process.exit(1)
}

console.log(`[css-budget] 通过：${total} / ${limit} 行（余量 ${limit - total}）`)
