import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const apkDir = join(root, 'android-google', 'app', 'build', 'outputs', 'apk', 'debug')
const releaseDir = join(root, 'release', 'android')

if (!existsSync(apkDir)) {
  throw new Error(`未找到安卓构建产物目录：${apkDir}`)
}

const apk = readdirSync(apkDir).find((name) => name.endsWith('.apk'))
if (!apk) {
  throw new Error(`未找到安卓调试 APK：${apkDir}`)
}

mkdirSync(releaseDir, { recursive: true })
const destination = join(releaseDir, apk)
if (existsSync(destination)) rmSync(destination, { force: true })
copyFileSync(join(apkDir, apk), destination)
console.log(`已生成：${destination}`)
