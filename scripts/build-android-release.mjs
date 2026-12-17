/** 安卓正式版（release）打包：校验签名配置 → assembleRelease → 复制 APK 到 release/android */
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = join(root, 'android-google')
const apkDir = join(androidDir, 'app', 'build', 'outputs', 'apk', 'release')
const releaseDir = join(root, 'release', 'android')

function fail(message) {
  console.error(`[安卓正式版打包] ${message}`)
  process.exit(1)
}

// —— 版本号（用于产物命名，与 build.gradle.kts 保持一致） ——
const gradlePath = join(androidDir, 'app', 'build.gradle.kts')
if (!existsSync(gradlePath)) fail(`未找到 ${gradlePath}`)
const gradleText = readFileSync(gradlePath, 'utf8')
const nameMatch = gradleText.match(/^val\s+appVersionName\s*=\s*"([^"]+)"/m)
const codeMatch = gradleText.match(/^val\s+appVersionCode\s*=\s*(\d+)/m)
if (!nameMatch || !codeMatch) fail('无法从 build.gradle.kts 读取 appVersionName / appVersionCode')
const versionName = nameMatch[1]
const versionCode = codeMatch[1]

// —— 签名配置校验：release 构建类型使用别名 upload 的正式密钥库 ——
const defaultKeystore = join(androidDir, 'my-upload-key.jks')
const envKeystore = process.env.KEYSTORE_PATH
const keystorePath = envKeystore
  ? isAbsolute(envKeystore)
    ? envKeystore
    : resolve(root, envKeystore)
  : defaultKeystore
if (!existsSync(keystorePath)) {
  fail(
    `未找到正式版签名密钥库：${keystorePath}\n` +
      '请将 my-upload-key.jks 放到 android-google/，或设置 KEYSTORE_PATH 指向你的密钥库。\n' +
      '如需新建密钥库（注意：别名必须为 upload），可执行：\n' +
      `  keytool -genkeypair -v -keystore "${defaultKeystore}" -alias upload -keyalg RSA -keysize 2048 -validity 10000`,
  )
}
if (!process.env.STORE_PASSWORD || !process.env.KEY_PASSWORD) {
  fail('正式版签名需要环境变量 STORE_PASSWORD 与 KEY_PASSWORD（密钥别名固定为 upload）。')
}

// —— 构建 release APK（与现有 build:apk 一致，使用系统 gradle） ——
console.log(`[安卓正式版打包] 构建 ${versionName}（${versionCode}）...`)
const build = spawnSync('gradle', ['assembleRelease', '--no-daemon'], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: true,
  // 统一为绝对路径，避免相对 KEYSTORE_PATH 在 Gradle 中的基准目录歧义
  env: { ...process.env, KEYSTORE_PATH: keystorePath },
})
if (build.error) fail(`无法启动 Gradle：${build.error.message}`)
if (build.status !== 0) fail(`assembleRelease 失败（退出码 ${build.status}）`)

// —— 复制产物（release 目录可能有多个 ABI 包，取最新生成的） ——
if (!existsSync(apkDir)) fail(`未找到构建产物目录：${apkDir}`)
const apks = readdirSync(apkDir)
  .filter((name) => name.endsWith('.apk'))
  .map((name) => ({ path: join(apkDir, name), mtime: statSync(join(apkDir, name)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime)
if (apks.length === 0) fail(`未找到 release APK：${apkDir}`)

mkdirSync(releaseDir, { recursive: true })
const destination = join(releaseDir, `lan-transfer-${versionName}-${versionCode}.apk`)
if (existsSync(destination)) rmSync(destination, { force: true })
copyFileSync(apks[0].path, destination)
console.log(`[安卓正式版打包] 已生成：${destination}`)
