import { t } from '../../i18n'
import type { RemoteEntry, RemoteSelectionItem } from '../../types'

export interface Crumb {
  name: string
  path: string
}

export interface ExplorerLocation {
  crumbs: Crumb[]
  path: string
}

export const rootName = (path: string) =>
  path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

export const formatDate = (value: number) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'svg',
  'avif',
  'heic',
])

export const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'webm',
  'mkv',
  'avi',
  'wmv',
])

export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const isImageEntry = (entry: RemoteEntry) =>
  !entry.isDir && IMAGE_EXTENSIONS.has(extensionOf(entry.name))

export const isVideoEntry = (entry: RemoteEntry) =>
  !entry.isDir && VIDEO_EXTENSIONS.has(extensionOf(entry.name))

/** 网格视图每批渲染数量，滚动到底部继续追加 */
export const GRID_PAGE_SIZE = 60

export const typeLabel = (entry: RemoteEntry) => {
  if (entry.isDir) return t('remote.folderType')
  const dot = entry.name.lastIndexOf('.')
  if (dot <= 0 || dot === entry.name.length - 1) return t('remote.fileType')
  return t('remote.extFile', { ext: entry.name.slice(dot + 1).toUpperCase() })
}

export const toSelection = (entry: RemoteEntry): RemoteSelectionItem => ({
  path: entry.path,
  name: entry.name,
  isDir: entry.isDir,
})
