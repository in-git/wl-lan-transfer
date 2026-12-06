import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlignLeft,
  ChevronDown,
  ChevronUp,
  FolderSearch,
  Loader2,
  Search,
  Trash2,
  Type,
  X,
} from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import Avatar from '../../components/Avatar'
import { RemoteFilesDialog } from '../../components/RemoteFilesDialog'
import FileGroupItem from './FileGroupItem'
import MessageItem from './MessageItem'
import FileTypeIcon from '../../components/FileTypeIcon'
import { useDevicePicker } from '../../components/DevicePicker'
import { IconBack, IconPaperclip, IconSend } from '../../components/Icons'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { groupFileMessages } from '../../lib/conversations'
import { fileExt, fileKind, formatSize } from '../../lib/format'
import {
  buildRichHtmlFile,
  isRichHtmlMessage,
  plainTextFromRichHtml,
  sanitizeRichHtml,
} from '../../lib/richHtml'
import { handlePasteFiles, type PendingFile } from './paste-files'
import type {
  ChatMessage,
  ConversationTarget,
  DropRequest,
  RemoteAccessSessionState,
  RemoteListing,
  SelfInfo,
} from '../../types'

const HEIGHT_KEY = 'lanlink.composerHeight'
const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
const DEFAULT_HEIGHT = 262

// 输入框级拖拽开关：PC 端富文本模式不需要接管 H5 拖拽事件。
// 关闭后拖拽交给窗口级 drop target 处理，避免在富文本输入框内直接内联图片。
const ENABLE_RICH_COMPOSER_DRAG_DROP = false

/** 模糊匹配：忽略大小写与空白，查询字符按顺序出现即可命中 */
const fuzzyMatch = (text: string, query: string) => {
  const target = query.toLowerCase().replace(/\s+/g, '')
  if (!target) return true
  const source = text.toLowerCase()
  let index = 0
  for (let i = 0; i < source.length && index < target.length; i += 1) {
    if (source[i] === target[index]) index += 1
  }
  return index === target.length
}

const readImageAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

const readClipboardImageFiles = (clipboard: DataTransfer | null): File[] => {
  if (!clipboard) return []
  const fromItems = Array.from(clipboard.items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (fromItems.length) return fromItems
  return Array.from(clipboard.files).filter((file) => file.type.startsWith('image/'))
}

const focusRichInputAt = (el: HTMLDivElement, x?: number, y?: number) => {
  const selection = document.getSelection()
  if (x !== undefined && y !== undefined) {
    const range = document.caretRangeFromPoint?.(x, y)
    if (range && selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }
  el.focus()
  if (selection?.anchorNode && !el.contains(selection.anchorNode)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
}

const createComposerImage = (src: string): HTMLElement => {
  const wrapper = document.createElement('span')
  wrapper.className = 'composer-image-item'
  wrapper.contentEditable = 'false'

  const image = document.createElement('img')
  image.className = 'composer-image'
  image.src = src
  image.alt = '图片'
  image.draggable = false

  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'composer-image-remove'
  remove.contentEditable = 'false'
  remove.setAttribute('aria-label', '删除图片')

  wrapper.append(image, remove)
  return wrapper
}

const insertRichNode = (el: HTMLDivElement, node: Node, x?: number, y?: number) => {
  focusRichInputAt(el, x, y)
  const selection = document.getSelection()
  if (!selection || selection.rangeCount === 0) {
    el.append(node)
    return
  }
  const range = selection.getRangeAt(0)
  if (!el.contains(range.commonAncestorContainer)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
  const target = selection.getRangeAt(0)
  target.deleteContents()
  target.insertNode(node)
  const after = document.createRange()
  after.setStartAfter(node)
  after.collapse(true)
  selection.removeAllRanges()
  selection.addRange(after)
}

const normalizeLocalPath = (value: string): string => {
  if (!value.toLowerCase().startsWith('file:///')) return value
  try {
    return decodeURIComponent(value.slice(8)).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return value.slice(8)
  }
}

interface ChatViewProps {
  peer: ConversationTarget
  self: SelfInfo
  messages: ChatMessage[]
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  dragging: boolean
  /** 外部文件是否悬停在输入框（composer）拖放区域 */
  dropOverComposer: boolean
  dropRequest?: DropRequest | null
  onBack: () => void
  onSendText: (text: string, rich?: boolean) => void
  onPickFiles: () => void
  onSendFiles: (peerId: string, paths: string[]) => void
  onOpen: (path: string) => void
  onFileOpening?: () => void
  onReveal: (path: string) => void
  onOpenDownloadDir: () => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleStar: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onClear: (peerId: string) => void
  onShowToast?: (msg: string) => void
  /** 当前设备信任级别，2 为绝对信任 */
  trustLevel: number
  /** 当前设备的远程访问会话 */
  remoteAccess: RemoteAccessSessionState | null
  onStartRemoteAccess: (peerId: string) => void
  onStopRemoteAccess: (peerId: string) => void
  onListRemoteAccess: (peerId: string, path: string) => Promise<RemoteListing>
  onDownloadRemoteFile: (peerId: string, path: string) => Promise<string | null>
}

export default function ChatView({
  peer,
  self,
  messages,
  hasMore,
  loadingMore,
  onLoadMore,
  dragging,
  dropOverComposer,
  dropRequest,
  onBack,
  onSendText,
  onPickFiles,
  onSendFiles,
  onOpen,
  onFileOpening,
  onReveal,
  onOpenDownloadDir,
  onOpenUrl,
  onDelete,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleStar,
  onCancelReceive,
  onSetSendPaused,
  onSendMessages,
  onClear,
  onShowToast,
  trustLevel,
  remoteAccess,
  onStartRemoteAccess,
  onStopRemoteAccess,
  onListRemoteAccess,
  onDownloadRemoteFile,
}: ChatViewProps) {
  const [text, setText] = useState('')
  const [richMode, setRichMode] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())
  const [pastePreparing, setPastePreparing] = useState(false)
  const [richSending, setRichSending] = useState(false)
  const [previewsCollapsed, setPreviewsCollapsed] = useState(false)
  const [unreadMessage, setUnreadMessage] = useState<{ id: string; count: number } | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const { pickDevice } = useDevicePicker()
  const [composerHeight, setComposerHeight] = useState(() => {
    const saved = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= MIN_HEIGHT ? Math.min(saved, 360) : DEFAULT_HEIGHT
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const richInputRef = useRef<HTMLDivElement>(null)
  const heightRef = useRef(composerHeight)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const pendingFilesRef = useRef<PendingFile[]>([])
  const peerIdRef = useRef(peer.id)
  const pastePreparingRef = useRef(0)
  const handledDropIdRef = useRef(0)
  const richHtmlRef = useRef('')
  peerIdRef.current = peer.id
  pendingFilesRef.current = pendingFiles

  const syncRichComposer = () => {
    const el = richInputRef.current
    if (!el) return
    richHtmlRef.current = el.innerHTML
    setText(el.innerText.replace(/\n$/, ''))
  }

  const clearRichComposer = () => {
    richHtmlRef.current = ''
    if (richInputRef.current) richInputRef.current.innerHTML = ''
  }

  const restoreRef = useRef<{ top: number; height: number } | null>(null)
  const lastTailRef = useRef<{ peerId: string; id: string | undefined } | null>(null)
  const atBottomRef = useRef(true)
  const unreadRef = useRef<{ id: string; count: number } | null>(null)
  unreadRef.current = unreadMessage

  const findMessageNode = (id: string): HTMLElement | null => {
    const el = scrollRef.current
    if (!el) return null
    return (
      Array.from(el.querySelectorAll<HTMLElement>('[data-message-ids]')).find((node) =>
        (node.dataset.messageIds ?? '').split(' ').includes(id),
      ) ?? null
    )
  }

  const isNodeVisible = (node: HTMLElement): boolean => {
    const el = scrollRef.current
    if (!el) return false
    const view = el.getBoundingClientRect()
    const box = node.getBoundingClientRect()
    return box.bottom > view.top && box.top < view.bottom
  }

  const clearUnread = () => {
    if (unreadRef.current) {
      unreadRef.current = null
      setUnreadMessage(null)
    }
  }

  useEffect(() => {
    setText('')
    clearRichComposer()
    setPendingFiles([])
    pendingFilesRef.current = []
    setFailedThumbs(new Set())
    pastePreparingRef.current = 0
    setPastePreparing(false)
    restoreRef.current = null
    atBottomRef.current = true
    unreadRef.current = null
    setUnreadMessage(null)
    const el = scrollRef.current
    if (!el) return
    const scrollToBottom = () => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight
    }
    scrollToBottom()
    const frame = requestAnimationFrame(scrollToBottom)
    const timer = window.setTimeout(scrollToBottom, 100)
    // 图片等异步内容加载后会撑高滚动区，仅靠定时器容易停在“差一点”的位置。
    // 首次进入时持续跟踪内容高度变化，只要仍在底部就重新贴底。
    const resizeObserver = new ResizeObserver(scrollToBottom)
    resizeObserver.observe(el)
    const observeChildren = () => {
      Array.from(el.children).forEach((child) => resizeObserver.observe(child))
    }
    observeChildren()
    const mutationObserver = new MutationObserver(() => {
      observeChildren()
      scrollToBottom()
    })
    mutationObserver.observe(el, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
    }
  }, [peer.id])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const tailId = messages[messages.length - 1]?.id

    if (restoreRef.current) {
      const { top, height } = restoreRef.current
      restoreRef.current = null
      el.scrollTop = top + (el.scrollHeight - height)
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    } else if (lastTailRef.current?.peerId === peer.id && lastTailRef.current.id !== tailId) {
      const previousTailId = lastTailRef.current.id
      const previousIndex = previousTailId
        ? messages.findIndex((message) => message.id === previousTailId)
        : -1
      const added = messages.slice(previousIndex + 1)
      const incoming = added.filter((message) => message.direction === 'in')
      const outgoing = added.some((message) => message.direction === 'out')

      if (atBottomRef.current || outgoing) {
        el.scrollTop = el.scrollHeight
        atBottomRef.current = true
        clearUnread()
      } else if (incoming.length) {
        const target = incoming[incoming.length - 1]
        requestAnimationFrame(() => {
          const node = findMessageNode(target.id)
          if (node && isNodeVisible(node)) {
            clearUnread()
          } else if (unreadRef.current?.id === target.id) {
            setUnreadMessage((prev) => ({ id: target.id, count: prev?.count ?? 1 }))
          } else {
            unreadRef.current = { id: target.id, count: incoming.length }
            setUnreadMessage({ id: target.id, count: incoming.length })
          }
        })
      }
    }

    lastTailRef.current = { peerId: peer.id, id: tailId }
  }, [messages, peer.id])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    const unread = unreadRef.current
    if (unread) {
      const node = findMessageNode(unread.id)
      if ((node && isNodeVisible(node)) || atBottomRef.current) clearUnread()
    }
    if (!hasMore || loadingMore || el.scrollTop > 60) return
    restoreRef.current = { top: el.scrollTop, height: el.scrollHeight }
    onLoadMore()
  }

  const jumpToNewMessage = () => {
    const el = scrollRef.current
    const unread = unreadRef.current
    if (!el || !unread) return
    const node = findMessageNode(unread.id)
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'end' })
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
    clearUnread()
  }

  const handleLoadClick = () => {
    const el = scrollRef.current
    if (!el) return
    restoreRef.current = { top: el.scrollTop, height: el.scrollHeight }
    onLoadMore()
  }

  useEffect(() => {
    const onResize = () => {
      const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
      if (heightRef.current > limit) {
        heightRef.current = limit
        setComposerHeight(limit)
      }
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      stopDragRef.current?.()
    }
  }, [])

  const canSend = !pastePreparing && !richSending && (
    text.trim().length > 0 || Boolean(richMode && richInputRef.current?.querySelector('.composer-image-item'))
  )
  const canSendPending = peer.online && !pastePreparing && !richSending && pendingFiles.length > 0
  const messageGroups = useMemo(() => groupFileMessages(messages), [messages])
  const searchActive = searchOpen && searchQuery.trim().length > 0
  const visibleGroups = useMemo(() => {
    if (!searchActive) return messageGroups
    return messageGroups.filter((group) => {
      const items = Array.isArray(group) ? group : [group]
      return items.some((item) => {
        const content =
          item.kind === 'text'
            ? isRichHtmlMessage(item.text)
              ? plainTextFromRichHtml(item.text as string)
              : (item.text ?? '')
            : `${item.fileName ?? ''} ${item.filePath ?? ''}`
        return fuzzyMatch(content, searchQuery)
      })
    })
  }, [messageGroups, searchActive, searchQuery])
  const searchCount = useMemo(
    () => visibleGroups.reduce((sum, group) => sum + (Array.isArray(group) ? group.length : 1), 0),
    [visibleGroups],
  )
  // 当前页所有图片，点击任意图片时交给系统查看器统一翻看
  const pageImages = useMemo(() => {
    const seen = new Set<string>()
    const paths: string[] = []
    for (const item of messages) {
      if (item.kind === 'text' || !item.filePath) continue
      if (fileKind(item.fileName ?? '') !== 'image') continue
      if (seen.has(item.filePath)) continue
      seen.add(item.filePath)
      paths.push(item.filePath)
    }
    return paths
  }, [messages])
  const openImage = (path: string) => {
    onFileOpening?.()
    void api.openImages(pageImages, path)
  }

  useEffect(() => {
    setSearchOpen(false)
    setSearchQuery('')
  }, [peer.id])

  const sendToDevice = async (items: ChatMessage[]) => {
    const targetId = await pickDevice({ currentPeerId: peer.id })
    if (targetId) onSendMessages(targetId, items)
  }

  const buildPending = async (paths: string[]): Promise<PendingFile[]> => {
    const seen = new Set(pendingFilesRef.current.map((f) => f.path))
    const added: PendingFile[] = []
    for (const rawPath of paths) {
      const p = normalizeLocalPath(rawPath)
      if (seen.has(p)) continue
      seen.add(p)
      const name = p.split(/[\\/]/).pop() ?? p
      const ext = fileExt(name).toLowerCase()
      const kind = fileKind(name)
      const isImage = kind === 'image'
      let size: number | undefined
      try {
        const s = await api.fileSize(p)
        if (s != null) size = s
      } catch { /* ignore */ }
      added.push({
        path: p,
        name,
        size,
        kind,
        ext,
        isImage,
        thumbSrc: isImage ? convertFileSrc(p) : undefined,
      })
    }
    return added
  }

  const beginPaste = () => {
    pastePreparingRef.current += 1
    setPastePreparing(true)
  }

  const endPaste = () => {
    pastePreparingRef.current = Math.max(0, pastePreparingRef.current - 1)
    if (pastePreparingRef.current === 0) setPastePreparing(false)
  }

  const appendPending = (incoming: PendingFile[], expectedPeerId: string) => {
    if (!incoming.length || peerIdRef.current !== expectedPeerId) return
    setPendingFiles((prev) => {
      const seen = new Set(prev.map((f) => f.path))
      const added = incoming.filter((f) => {
        if (seen.has(f.path)) return false
        seen.add(f.path)
        return true
      })
      if (!added.length) return prev
      const next = [...prev, ...added]
      pendingFilesRef.current = next
      return next
    })
  }

  const handleComposerDragOver = (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => {
    // 开关关闭时，富文本模式不处理输入框自身的 dragover，不拦截默认行为。
    if (richMode && !ENABLE_RICH_COMPOSER_DRAG_DROP) return
    const types = event.dataTransfer?.types
    if (!types) return
    if (types.includes('application/x-lanlink-files') || types.includes('Files')) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleComposerDrop = (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => {
    // 开关关闭时，富文本模式不处理输入框自身的 drop，交由窗口级拖放逻辑处理。
    if (richMode && !ENABLE_RICH_COMPOSER_DRAG_DROP) return
    const transfer = event.dataTransfer
    if (!transfer) return
    const internal = transfer.types.includes('application/x-lanlink-files')
    const hasFiles =
      Array.from(transfer.items).some((item) => item.kind === 'file') ||
      (transfer.files?.length ?? 0) > 0
    const target = event.target as HTMLElement | null
    const isTextarea = target?.tagName === 'TEXTAREA'
    if (isTextarea) {
      console.log('[chat][textarea] drop dataTransfer', {
        types: Array.from(transfer.types),
        items: Array.from(transfer.items).map((item) => ({
          kind: item.kind,
          type: item.type,
        })),
        files: Array.from(transfer.files).map((file) => ({
          name: file.name,
          type: file.type,
          size: file.size,
        })),
        textPlain: transfer.getData('text/plain'),
        lanlinkFiles: transfer.getData('application/x-lanlink-files'),
        internal,
        hasFiles,
        richMode,
        currentText: text,
      })
    }
    if (!internal && !hasFiles) return
    event.preventDefault()
    event.stopPropagation()
    if (!peer.online) return

    // 事件开关：富文本直接内联图片，普通文本落盘副本并加入待发送区
    if (richMode) {
      const el = richInputRef.current
      if (!el) return
      const { clientX, clientY } = event
      focusRichInputAt(el, clientX, clientY)
      const imageFiles = Array.from(transfer.files).filter((file) => file.type.startsWith('image/'))
      void (async () => {
        const sources: string[] = []
        for (const file of imageFiles) {
          try {
            sources.push(await readImageAsDataUrl(file))
          } catch { /* ignore */ }
        }
        if (sources.length === 0 && internal) {
          try {
            const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
            if (Array.isArray(paths)) sources.push(...paths.map((path) => convertFileSrc(path)))
          } catch { /* ignore */ }
        }
        for (const src of sources) {
          insertRichNode(el, createComposerImage(src), clientX, clientY)
        }
        syncRichComposer()
      })()
      return
    }

    const handled = handlePasteFiles({
      clipboard: transfer,
      online: peer.online,
      expectedPeerId: peer.id,
      beginPaste,
      endPaste,
      buildPending,
      appendPending,
      showToast: onShowToast,
    })
    if (isTextarea) {
      console.log('[chat][textarea] handlePasteFiles result', {
        handled,
        internal,
        textAfter: text,
      })
    }
    if (handled || !internal) return

    // dataTransfer 里没有 File 对象时，退回用内部路径直接加入待发送区
    try {
      const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
      if (isTextarea) {
        console.log('[chat][textarea] fallback lanlink paths', paths)
      }
      if (!Array.isArray(paths) || paths.length === 0) return
      void (async () => {
        const added = await buildPending(paths)
        appendPending(added, peer.id)
        if (added.length > 0) onShowToast?.(`已添加 ${added.length} 个文件到待发送`)
      })()
    } catch { /* ignore */ }
  }

  const handleRichClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const button = target.closest('.composer-image-remove')
    if (!button) return
    const item = button.closest('.composer-image-item')
    const el = richInputRef.current
    if (!item || !el?.contains(item)) return
    event.preventDefault()
    event.stopPropagation()
    item.remove()
    const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
    const onlyBreaks = /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>)*$/i.test(el.innerHTML.trim())
    if (!el.innerText.trim() && !hasMedia && onlyBreaks) clearRichComposer()
    else syncRichComposer()
  }

  const handleRichPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const el = richInputRef.current
    const clipboard = event.clipboardData
    const html = clipboard?.getData('text/html') ?? ''
    if (el && html) {
      event.preventDefault()
      focusRichInputAt(el)
      document.execCommand('insertHTML', false, sanitizeRichHtml(html))
      syncRichComposer()
      return
    }
    const images = readClipboardImageFiles(clipboard)
    if (!el || images.length === 0) {
      const handled = handlePasteFiles({
        clipboard,
        online: peer.online,
        expectedPeerId: peer.id,
        beginPaste,
        endPaste,
        buildPending,
        appendPending,
        showToast: onShowToast,
      })
      if (handled) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      const plain = clipboard?.getData('text/plain') ?? ''
      if (plain) document.execCommand('insertText', false, plain)
      return
    }

    event.preventDefault()
    void (async () => {
      for (const file of images) {
        try {
          insertRichNode(el, createComposerImage(await readImageAsDataUrl(file)))
        } catch { /* ignore */ }
      }
      syncRichComposer()
    })()
  }

  useEffect(() => {
    if (!dropRequest || dropRequest.id === handledDropIdRef.current) return
    if (dropRequest.peerId !== peer.id) return
    handledDropIdRef.current = dropRequest.id
    void (async () => {
      const added = await buildPending(dropRequest.paths)
      appendPending(added, dropRequest.peerId)
      if (added.length > 0) onShowToast?.(`已添加 ${added.length} 个文件到待发送`)
    })()
  }, [dropRequest, peer.id, onShowToast, buildPending, appendPending])

  const pickAndPreview = async () => {
    if (!peer.online) return
    const expectedPeerId = peer.id
    beginPaste()
    try {
      const selected = await open({ multiple: true, title: '选择要发送的文件' })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      const added = await buildPending(paths)
      appendPending(added, expectedPeerId)
    } catch (err) {
      onShowToast?.(String(err))
    } finally {
      endPaste()
    }
  }

  const submit = async () => {
    const hasRichImages = richMode && Boolean(richInputRef.current?.querySelector('.composer-image-item'))
    const value = text.trim()
    if (pastePreparing || richSending || (!value && !hasRichImages)) return

    if (richMode) {
      const html = richHtmlRef.current || richInputRef.current?.innerHTML || ''
      if (!html.trim()) return
      setRichSending(true)
      try {
        const path = await api.saveRichHtmlFile(buildRichHtmlFile(html))
        setText('')
        clearRichComposer()
        onSendFiles(peer.id, [path])
      } catch (err) {
        onShowToast?.(String(err))
      } finally {
        setRichSending(false)
      }
      return
    }

    setText('')
    onSendText(value, false)
  }

  // 切换回富文本时优先恢复 HTML；从文本模式编辑过则用纯文本重建
  useEffect(() => {
    if (!richMode) return
    const el = richInputRef.current
    if (!el) return
    if (richHtmlRef.current) {
      if (el.innerHTML !== richHtmlRef.current) el.innerHTML = richHtmlRef.current
    } else if (el.innerText.replace(/\n$/, '') !== text) {
      el.innerText = text
    }
    // 仅需在模式切换时同步一次，输入过程中不回写 DOM，避免光标跳动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [richMode])

  const submitPending = () => {
    if (pastePreparing || !canSendPending) return
    const paths = pendingFiles.map((f) => f.path)
    setPendingFiles([])
    pendingFilesRef.current = []
    onSendFiles(peer.id, paths)
  }

  const removePending = (path: string) => {
    setPendingFiles((prev) => {
      const next = prev.filter((f) => f.path !== path)
      pendingFilesRef.current = next
      return next
    })
    setFailedThumbs((prev) => {
      if (!prev.has(path)) return prev
      const next = new Set(prev)
      next.delete(path)
      return next
    })
  }

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    drag.current = { y: event.clientY, height: heightRef.current }
    document.body.classList.add('composer-resizing')

    const move = (nativeEvent: PointerEvent) => {
      if (!drag.current) return
      const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
      const next = Math.max(
        MIN_HEIGHT,
        Math.min(limit, drag.current.height + drag.current.y - nativeEvent.clientY),
      )
      heightRef.current = next
      setComposerHeight(next)
    }
    const stop = () => {
      if (!drag.current) return
      drag.current = null
      document.body.classList.remove('composer-resizing')
      localStorage.setItem(HEIGHT_KEY, String(Math.round(heightRef.current)))
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      stopDragRef.current = null
    }
    stopDragRef.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  const accessActive = remoteAccess?.status === 'granted'
  const accessPending = remoteAccess?.status === 'pending'
  const isAndroidPeer =
    (peer.platform ?? '').toLowerCase() === 'android' ||
    (!peer.platform && /^\d{6,12}$/.test(peer.id))
  const [remoteOpen, setRemoteOpen] = useState(false)
  const previousAccessStatus = useRef<string | null>(null)

  useEffect(() => {
    const status = remoteAccess?.status ?? null
    if (status === 'granted' && previousAccessStatus.current !== 'granted') {
      setRemoteOpen(true)
    }
    if (!status) setRemoteOpen(false)
    previousAccessStatus.current = status
  }, [remoteAccess?.status])

  return (
    <section className={`chat-panel${peer.online ? '' : ' offline'}`}>
      <header className="chat-header">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="chat-back" aria-label="返回设备列表" onClick={onBack}>
              <IconBack size={22} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>返回</TooltipContent>
        </Tooltip>
        <div className="chat-peer">
          <Avatar
            name={peer.name}
            size={42}
            status={peer.online ? 'online' : 'offline'}
            platform={peer.platform ?? (/^\d{6,12}$/.test(peer.id) ? 'android' : 'windows')}
          />
          <div>
            <div className="chat-peer-name">{peer.name}</div>
            <div className="chat-peer-sub">
              {peer.online ? `在线 · IP ${peer.ip}:${peer.port}` : '离线 · 消息将在其上线后自动发送'}
            </div>
          </div>
        </div>
        <div className="chat-actions">
          {trustLevel >= 2 && !isAndroidPeer && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="远程访问"
                  className={`chat-remote-icon${accessActive ? ' active' : ''}`}
                  disabled={!peer.online && !accessActive && !accessPending}
                  onClick={() => {
                    if (accessPending) onStopRemoteAccess(peer.id)
                    else if (accessActive) setRemoteOpen((open) => !open)
                    else onStartRemoteAccess(peer.id)
                  }}
                >
                  {accessPending ? (
                    <Loader2 size={17} className="spin" />
                  ) : (
                    <FolderSearch size={17} />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {accessPending
                  ? '取消远程访问申请'
                  : accessActive
                    ? remoteOpen
                      ? '关闭远程文件窗口'
                      : '打开远程文件'
                    : peer.online
                      ? '远程访问'
                      : '对方离线'}
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="搜索聊天记录"
                onClick={() => {
                  setSearchOpen((open) => {
                    if (open) setSearchQuery('')
                    return !open
                  })
                }}
              >
                <Search size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>搜索</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="清空当前会话记录"
                disabled={!messages.length}
                onClick={() => setClearOpen(true)}
              >
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>清空记录</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {remoteOpen && remoteAccess?.status === 'granted' && (
        <RemoteFilesDialog
          peerId={peer.id}
          peerName={peer.name}
          roots={remoteAccess.roots}
          onList={onListRemoteAccess}
          onDownload={onDownloadRemoteFile}
          onClose={() => setRemoteOpen(false)}
          onStop={() => onStopRemoteAccess(peer.id)}
        />
      )}

      {searchOpen && (
        <div className="chat-search-bar">
          <Search size={15} className="chat-search-icon" />
          <input
            autoFocus
            className="chat-search-input"
            value={searchQuery}
            placeholder="搜索聊天记录"
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearchOpen(false)
                setSearchQuery('')
              }
            }}
          />
          {searchActive && <span className="chat-search-count">{searchCount} 条</span>}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="关闭搜索"
            onClick={() => {
              setSearchOpen(false)
              setSearchQuery('')
            }}
          >
            <X size={15} />
          </Button>
        </div>
      )}

      <div className="messages-wrap">
      <div
        className="messages"
        ref={scrollRef}
        role="log"
        aria-label={`与 ${peer.name} 的聊天记录`}
        onScroll={handleScroll}
      >
        {(hasMore || loadingMore) && (
          <div className="chat-load-more">
            <button
              type="button"
              className="qq-outline-btn"
              disabled={loadingMore}
              onClick={handleLoadClick}
            >
              {loadingMore ? '正在加载…' : '加载更早的消息'}
            </button>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p>还没有消息</p>
            <span>发送第一句话，或直接把文件拖进窗口</span>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="chat-empty">
            <p>没有匹配的消息</p>
            <span>换个关键词试试</span>
          </div>
        ) : (
          visibleGroups.map((group, index) =>
            Array.isArray(group) ? (
              <FileGroupItem
                key={group[0].id}
                files={group}
                selfName={self.nickname}
                onOpen={onOpen}
                onOpenImage={openImage}
                onDownload={onDownload}
                onShareFile={(file) => void sendToDevice([file])}
                onDelete={onDelete}
                onToggleStar={onToggleStar}
                onNativeDrag={onNativeDrag}
                onSend={() => void sendToDevice(group)}
              />
            ) : (
              <MessageItem
                key={group.id ?? index}
                message={group}
                selfName={self.nickname}
                onOpen={onOpen}
                onOpenImage={openImage}
                onReveal={onReveal}
                onOpenUrl={onOpenUrl}
                onDelete={onDelete}
                onDownload={onDownload}
                onSaveAs={onSaveAs}
                onCopyImage={onCopyImage}
                onNativeDrag={onNativeDrag}
                onToggleStar={onToggleStar}
                onCancelReceive={onCancelReceive}
                onSetSendPaused={onSetSendPaused}
                onSend={(message) => void sendToDevice([message])}
              />
            ),
          )
        )}
      </div>
      {unreadMessage && (
        <button type="button" className="new-message-pill" onClick={jumpToNewMessage}>
          有新消息{unreadMessage.count > 1 ? ` (${unreadMessage.count})` : ''}
        </button>
      )}
      {dragging && !dropOverComposer && (
        <div className="drop-overlay">
          <div>
            <IconPaperclip size={28} />
            <span>松开鼠标，添加到待发送区</span>
          </div>
        </div>
      )}
      </div>

      <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
        {pendingFiles.length > 0 && (
          <div className="composer-previews" role="list" aria-label="待发送文件预览">
            <button
              type="button"
              className="previews-collapse-btn"
              aria-label={previewsCollapsed ? '展开预览' : '收起预览'}
              onClick={() => setPreviewsCollapsed((v) => !v)}
              title={previewsCollapsed ? '展开预览' : '收起预览'}
            >
              {previewsCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {!previewsCollapsed && pendingFiles.map((pf) => (
              <div key={pf.path} className="pending-item pending-thumb-item" role="listitem" title={pf.name}>
                {pf.isImage && pf.thumbSrc && !failedThumbs.has(pf.path) ? (
                  <img
                    className="pending-thumb-img"
                    src={pf.thumbSrc}
                    alt={pf.name}
                    draggable={false}
                    onError={() => setFailedThumbs((prev) => new Set(prev).add(pf.path))}
                  />
                ) : (
                  <div className="pending-file-tile">
                    {pf.size != null && (
                      <span className="pending-file-size">{formatSize(pf.size)}</span>
                    )}
                    <FileTypeIcon fileName={pf.name} size={28} />
                    <span className="pending-file-name">{pf.name}</span>
                  </div>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pending-remove-abs"
                  aria-label="移除"
                  onClick={() => removePending(pf.path)}
                >
                  <X size={12} />
                </Button>
              </div>
            ))}
          </div>
        )}
        <div
          className="composer-resizer"
          title="上下拖动调整输入框高度"
          onPointerDown={beginResize}
        >
          <span />
        </div>
        <div className="composer-row">
          <div className="textarea-wrap">
            {dropOverComposer && (
              <div className="drop-overlay composer-drop-overlay">
                <div>
                  <IconPaperclip size={22} />
                  <span>松开鼠标，放下文件</span>
                </div>
              </div>
            )}
            {richMode ? (
              <div
                ref={richInputRef}
                className="composer-input composer-rich-input"
                role="textbox"
                aria-multiline="true"
                aria-label={peer.online ? `发送给 ${peer.name}` : `发送给 ${peer.name}（离线，上线后自动发送）`}
                contentEditable
                suppressContentEditableWarning
                onDragOver={handleComposerDragOver}
                onDrop={handleComposerDrop}
                onClick={handleRichClick}
                data-placeholder={
                  peer.online
                    ? `发送给 ${peer.name}（Enter 发送，Shift+Enter 换行）`
                    : '对方离线，消息将在其上线后自动发送'
                }
                onInput={(event) => {
                  const el = event.currentTarget
                  const value = el.innerText.replace(/\n$/, '')
                  const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
                  const onlyBreaks = /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>)*$/i.test(el.innerHTML.trim())
                  // 只有真正空内容（仅剩 <br>）才清空；图片或样式节点不能按 innerText 判空
                  if (!value && !hasMedia && onlyBreaks) {
                    clearRichComposer()
                  } else {
                    richHtmlRef.current = el.innerHTML
                  }
                  setText(value)
                }}
                onPaste={handleRichPaste}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (pastePreparing) {
                      onShowToast?.('图片正在准备，请稍候')
                      return
                    }
                    if (pendingFiles.length > 0) submitPending()
                    else submit()
                  }
                }}
              />
            ) : (
            <textarea
              className="composer-input"
              value={text}
              rows={1}
              aria-label={peer.online ? `发送给 ${peer.name}` : `发送给 ${peer.name}（离线，上线后自动发送）`}
              placeholder={
                peer.online
                  ? `发送给 ${peer.name}（Enter 发送，Shift+Enter 换行）`
                  : '对方离线，消息将在其上线后自动发送'
              }
              onChange={(event) => {
                richHtmlRef.current = ''
                setText(event.target.value)
              }}
              onDragOver={handleComposerDragOver}
              onDrop={handleComposerDrop}
              onPaste={(event) => {
                const handled = handlePasteFiles({
                  clipboard: event.clipboardData,
                  online: peer.online,
                  expectedPeerId: peer.id,
                  beginPaste,
                  endPaste,
                  buildPending,
                  appendPending,
                  showToast: onShowToast,
                })
                if (handled) event.preventDefault()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (pastePreparing) {
                    onShowToast?.('图片正在准备，请稍候')
                    return
                  }
                  if (pendingFiles.length > 0) submitPending()
                  else submit()
                }
              }}
            />
            )}
            <div className="composer-actions">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className={`composer-mode-btn${richMode ? ' active' : ''}`}
                    size="icon"
                    aria-label={richMode ? '切换到文本模式' : '切换到富文本模式'}
                    aria-pressed={richMode}
                    onClick={() => setRichMode((prev) => !prev)}
                  >
                    {richMode ? <AlignLeft size={19} /> : <Type size={19} />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {richMode ? '切换到文本模式' : '切换到富文本模式'}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="send-attach-btn"
                    size="icon"
                    aria-label="发送文件"
                    onClick={pickAndPreview}
                    disabled={!peer.online}
                  >
                    <IconPaperclip size={19} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>发送文件</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="send-btn"
                    size="icon"
                    disabled={!(canSend || canSendPending)}
                    aria-label={canSendPending ? `发送 ${pendingFiles.length} 个文件` : '发送'}
                    onClick={() => {
                      if (canSendPending) submitPending()
                      else submit()
                    }}
                  >
                    <IconSend size={19} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {canSendPending ? `发送 ${pendingFiles.length} 个文件` : canSend ? '发送' : '无法发送'}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </footer>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空聊天记录？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除与「{peer.name}」的全部聊天记录，此操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onClear(peer.id)
                setClearOpen(false)
              }}
            >
              清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
