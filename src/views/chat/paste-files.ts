import { invoke } from '@tauri-apps/api/core'
import { api } from '../../lib/api'
import { fileExt } from '../../lib/format'
import { t } from '../../i18n'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'ico'])
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  ico: 'image/x-icon',
}

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error(t('chat.imageReadFailed')))
    reader.readAsDataURL(file)
  })

const isImageFile = (file: File): boolean =>
  file.type.startsWith('image/') || IMAGE_EXTS.has(fileExt(file.name).toLowerCase())

const normalizeImageDataUrl = (dataUrl: string, file: File): string => {
  if (dataUrl.startsWith('data:image/')) return dataUrl
  const mime = IMAGE_MIME_BY_EXT[fileExt(file.name).toLowerCase()] ?? 'image/png'
  return dataUrl.replace(/^data:[^,]*/, `data:${mime}`)
}

export interface PendingFile {
  path: string
  name: string
  size?: number
  kind: string
  ext: string
  isImage: boolean
  thumbSrc?: string
  /** 是否由拖入加入待发送区：仅拖入的大批量发送才展示全屏进度 */
  viaDrop?: boolean
  /** 发送方相对路径（拖入文件夹时保留目录结构） */
  relPath?: string | null
}

export interface PasteFilesOptions {
  clipboard: DataTransfer | null
  expectedPeerId: string
  expectedPeerName: string
  beginPaste: () => void
  endPaste: () => void
  buildPending: (paths: string[], viaDrop?: boolean, relPaths?: (string | null)[]) => Promise<PendingFile[]>
  appendPending: (files: PendingFile[], peerId: string) => void
  showToast?: (message: string) => void
  /** 标记外部剪贴板图片生成的临时文件，便于移除 / 切换会话时清理 */
  markTempPaths?: (paths: string[]) => void
  /** 本次加入的来源是拖入 */
  viaDrop?: boolean
}

/** 收集剪贴板里的图片项；items 和 files 可能指向同一图片，按 size+type+name 去重 */
function collectImageFiles(clipboard: DataTransfer): File[] {
  const items = Array.from(clipboard.items)
  const clipboardFiles = Array.from(clipboard.files ?? [])
  const imageFiles: File[] = []
  const imageKeys = new Set<string>()
  const tryAdd = (file: File | null | undefined) => {
    if (!file || !isImageFile(file)) return
    const key = `${file.size}|${file.type}|${file.name}`
    if (imageKeys.has(key)) return
    imageKeys.add(key)
    imageFiles.push(file)
  }
  for (const item of items) {
    if (item.kind === 'file') tryAdd(item.getAsFile())
  }
  for (const file of clipboardFiles) tryAdd(file)
  return imageFiles
}

function hasFileItems(clipboard: DataTransfer): boolean {
  return (
    Array.from(clipboard.items).some((item) => item.kind === 'file') ||
    Array.from(clipboard.files ?? []).length > 0
  )
}

/** 应用内部拖拽 / 复制携带的真实文件路径（自定义 MIME，无 File 对象） */
function collectLanlinkPaths(clipboard: DataTransfer): string[] {
  try {
    const raw = clipboard.getData('application/x-lanlink-files')
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : []
  } catch {
    return []
  }
}

/**
 * 处理剪贴板中的文件：图片落盘后加入待发送区，普通文件读取系统剪贴板路径后加入待发送区。
 * 返回 true 表示事件已消费，调用方应 preventDefault 且不要再插入纯文本。
 */
export function handlePasteFiles(options: PasteFilesOptions): boolean {
  const { clipboard, expectedPeerId, expectedPeerName, beginPaste, endPaste, buildPending, appendPending, showToast, markTempPaths, viaDrop } = options
  if (!clipboard) return false

  const imageFiles = collectImageFiles(clipboard)
  const files = hasFileItems(clipboard)
  const lanlinkPaths = collectLanlinkPaths(clipboard)

  if (imageFiles.length === 0 && !files && lanlinkPaths.length === 0) return false

  beginPaste()
  void (async () => {
    try {
      if (imageFiles.length > 0) {
        // 剪贴板是本应用截图（CF_HDROP 指向长期 screenshots 目录）时直接发送原文件
        const screenshots = await api.clipboardScreenshotImages().catch(() => [])
        if (screenshots.length > 0) {
          appendPending(await buildPending(screenshots, viaDrop), expectedPeerId)
          return
        }
        const results = await Promise.allSettled(
          imageFiles.map(async (file) => {
            const dataUrl = normalizeImageDataUrl(await readFileAsDataUrl(file), file)
            return api.saveClipboardImage(dataUrl, expectedPeerId, expectedPeerName)
          }),
        )
        const saved = results.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : [],
        )
        if (saved.length > 0) markTempPaths?.(saved)
        const failed = results.length - saved.length
        if (failed) showToast?.(t('chat.pasteImagesFailed', { count: failed }))
        appendPending(await buildPending(saved, viaDrop), expectedPeerId)
        return
      }

      // 内部拖拽只有路径没有 File，直接按路径加入待发送区
      if (lanlinkPaths.length > 0) {
        appendPending(await buildPending(lanlinkPaths, viaDrop), expectedPeerId)
        return
      }

      const paths = await Promise.race([
        invoke<string[]>('clipboard_files'),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error(t('chat.clipboardTimeout'))), 1200),
        ),
      ])
      if (paths?.length) {
        // 剪贴板里的文件夹要递归展开并携带相对路径，接收端才能保留目录结构
        const expanded = await api.expandDropPaths(paths)
        appendPending(
          await buildPending(expanded.paths, viaDrop, expanded.relPaths),
          expectedPeerId,
        )
      }
    } catch (err) {
      if (imageFiles.length > 0) showToast?.(t('chat.pasteImageError', { error: String(err) }))
      else if (lanlinkPaths.length > 0) showToast?.(t('chat.addFilesError', { error: String(err) }))
      // 普通文件读取失败通常是剪贴板里没有 CF_HDROP，静默忽略
    } finally {
      endPaste()
    }
  })()

  return true
}
