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

export type TimeSortOrder = 'desc' | 'asc' | null

export const sortByTime = (list: RemoteEntry[], order: TimeSortOrder): RemoteEntry[] => {
  if (!order) return list
  const direction = order === 'desc' ? -1 : 1
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return ((Number(a.modified) || 0) - (Number(b.modified) || 0)) * direction
  })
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
