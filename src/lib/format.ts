import type { ChatMessage } from '../types'
import { t } from '../i18n'

/** 大文件阈值：≥100MB 的文件不参与多文件合并 */
export const LARGE_FILE_THRESHOLD = 100 * 1024 * 1024
/** 超大文件阈值：≥1GB */
export const HUGE_FILE_THRESHOLD = 1024 * 1024 * 1024

export function isLargeFileMessage(message: ChatMessage): boolean {
  return message.kind === 'file' && (message.fileSize ?? 0) >= LARGE_FILE_THRESHOLD
}

/** 文件档位：小 ≤100MB，中 100MB–1GB，大 ≥1GB */
export type FileTier = 'small' | 'medium' | 'large'

export function fileTier(size?: number | null): FileTier {
  const bytes = size ?? 0
  if (bytes >= HUGE_FILE_THRESHOLD) return 'large'
  if (bytes >= LARGE_FILE_THRESHOLD) return 'medium'
  return 'small'
}

export function formatSize(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return t('format.unknownSize')
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

/** 传输速度，如 "12.5 MB/s" */
export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  return `${formatSize(bytesPerSecond)}/s`
}

/** 固定两位小数的传输速度，如 "12.50 MB/s" */
export function formatSpeedFixed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  if (bytesPerSecond < 1024) return `${bytesPerSecond.toFixed(2)} B/s`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytesPerSecond / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(2)} ${units[index]}/s`
}

/** 剩余时长，如 "32 秒" / "3 分 12 秒" */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return t('format.zeroSeconds')
  const total = Math.ceil(seconds)
  if (total < 60) return t('format.seconds', { n: total })
  const minutes = Math.floor(total / 60)
  if (minutes < 60) {
    const rest = total % 60
    return rest > 0
      ? t('format.minutesSeconds', { m: minutes, s: rest })
      : t('format.minutes', { m: minutes })
  }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0
    ? t('format.hoursMinutes', { h: hours, m: rest })
    : t('format.hours', { h: hours })
}

/** 传输耗时（毫秒）转为可读时长 */
export function formatElapsedMs(ms?: number | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms <= 0) {
    return t('format.zeroSeconds')
  }
  const seconds = ms / 1000
  if (seconds < 1) return t('format.seconds', { n: 1 })
  return formatDuration(seconds)
}

export function formatTime(ts: number): string {
  const date = new Date(ts)
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  const mo = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${mo}-${dd} ${hh}:${mm}`
}

export type FileKind = 'image' | 'video' | 'audio' | 'archive' | 'code' | 'doc' | 'file'

const KIND_MAP: Record<string, FileKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', heic: 'image', heif: 'image', ico: 'image',
  mp4: 'video', mkv: 'video', mov: 'video', avi: 'video', flv: 'video', wmv: 'video', webm: 'video', m4v: 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio', aac: 'audio', m4a: 'audio', ogg: 'audio',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive', iso: 'archive',
  js: 'code', ts: 'code', jsx: 'code', tsx: 'code', json: 'code', html: 'code', css: 'code', py: 'code', rs: 'code', java: 'code', go: 'code', c: 'code', cpp: 'code',
  pdf: 'doc', doc: 'doc', docx: 'doc', xls: 'doc', xlsx: 'doc', ppt: 'doc', pptx: 'doc', txt: 'doc', md: 'doc',
}

export function fileKind(fileName?: string | null): FileKind {
  if (!fileName) return 'file'
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return KIND_MAP[ext] ?? 'file'
}

export function fileExt(fileName?: string | null): string {
  if (!fileName) return 'FILE'
  const ext = fileName.split('.').pop() ?? ''
  if (!ext || ext === fileName) return 'FILE'
  return ext.toUpperCase().slice(0, 4)
}

/** 纯文本文件：聊天文件卡可直接展示正文预览 */
export function isPlainTextFile(fileName?: string | null): boolean {
  if (!fileName) return false
  return (fileName.split('.').pop() ?? '').toLowerCase() === 'txt'
}

/** 可能直接执行命令或修改系统的文件类型，打开前需要二次确认 */
const EXECUTABLE_EXTS = new Set([
  'exe', 'com', 'bat', 'cmd', 'msi', 'msp', 'scr', 'pif', 'cpl', 'msc', 'gadget',
  'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'reg', 'lnk',
  'jar', 'app', 'dmg', 'pkg', 'sh', 'command', 'run',
])

export function isExecutableFile(fileName?: string | null): boolean {
  if (!fileName) return false
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return EXECUTABLE_EXTS.has(ext)
}
