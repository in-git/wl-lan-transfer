import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlignLeft,
  ChevronDown,
  ChevronUp,
  CircleStop,
  Eye,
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
import FileGroupItem from './FileGroupItem'
import MessageItem from './MessageItem'
import FileTypeIcon from '../../components/file/FileTypeIcon'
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
import { t as translate, useT } from '../../i18n'
import { api } from '../../lib/api'
import { groupFileMessages } from '../../lib/conversations'
import { isShadowPeer } from '../../lib/shadowPeers'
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
  SelfInfo,
  SystemNotice,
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
  image.alt = translate('chat.imageAlt')
  image.draggable = false

  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'composer-image-remove'
  remove.contentEditable = 'false'
  remove.setAttribute('aria-label', translate('chat.removeImage'))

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
  onOpenRemoteFiles: (peerId: string) => void
  onStopRemoteAccess: (peerId: string) => void
  /** 对方正在访问本机时的共享状态 */
  sharedAccess: { peerName: string; roots: string[] } | null
  onOpenSharedAccess: (peerId: string) => void
  /** 共享流程系统提示，居中插入到消息流 */
  notices?: SystemNotice[]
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
  onOpenRemoteFiles,
  onStopRemoteAccess,
  sharedAccess,
  onOpenSharedAccess,
  notices = [],
}: ChatViewProps) {
  const t = useT()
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
  /** 消息分组与系统提示按时间归并，提示居中展示 */
  const streamEntries = useMemo(() => {
    const entries: Array<
      | { key: string; ts: number; group: ChatMessage[] | ChatMessage }
      | { key: string; ts: number; notice: SystemNotice }
    > = []
    for (const group of visibleGroups) {
      const first = Array.isArray(group) ? group[0] : group
      entries.push({ key: first?.id ?? String(entries.length), ts: first?.ts ?? 0, group })
    }
    if (!searchActive) {
      for (const notice of notices) {
        entries.push({ key: notice.id, ts: notice.ts, notice })
      }
    }
    entries.sort((a, b) => a.ts - b.ts)
    return entries
  }, [visibleGroups, notices, searchActive])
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
        if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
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
      if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
    })()
  }, [dropRequest, peer.id, onShowToast, buildPending, appendPending])

  const pickAndPreview = async () => {
    if (!peer.online) return
    const expectedPeerId = peer.id
    beginPaste()
    try {
      const selected = await open({ multiple: true, title: t('chat.pickFilesTitle') })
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
  const accessDeadline = accessPending ? remoteAccess?.deadline ?? 0 : 0
  const [accessLeft, setAccessLeft] = useState(0)

  useEffect(() => {
    if (!accessDeadline) {
      setAccessLeft(0)
      return
    }
    const tick = () =>
      setAccessLeft(Math.max(0, Math.ceil((accessDeadline - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [accessDeadline])

  return (
    <section className={`chat-panel${peer.online ? '' : ' offline'}`}>
      <header className="chat-header">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="chat-back" aria-label={t('chat.backToDevices')} onClick={onBack}>
              <IconBack size={22} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('chat.back')}</TooltipContent>
        </Tooltip>
        <div className="chat-peer">
          <Avatar
            name={peer.name}
            size={42}
            status={peer.online ? 'online' : 'offline'}
            platform={
              isShadowPeer(peer.id)
                ? undefined
                : (peer.platform ?? (/^\d{6,12}$/.test(peer.id) ? 'android' : 'windows'))
            }
          />
          <div>
            <div className="chat-peer-name">{peer.name}</div>
            <div className="chat-peer-sub">
              {isShadowPeer(peer.id)
                ? t('sidebar.shadowHint')
                : peer.online
                  ? t('chat.onlineIp', { address: `${peer.ip}:${peer.port}` })
                  : t('chat.offlineAutoSend')}
            </div>
          </div>
        </div>
        <div className="chat-actions">
          {sharedAccess && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.sharedMonitor')}
                  className="chat-remote-icon shared-active"
                  onClick={() => onOpenSharedAccess(peer.id)}
                >
                  <Eye size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.viewSharedMonitor')}</TooltipContent>
            </Tooltip>
          )}
          {trustLevel >= 2 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.remoteAccess')}
                  className={`chat-remote-icon${accessActive ? ' active' : ''}`}
                  disabled={!peer.online && !accessActive && !accessPending}
                  onClick={() => onOpenRemoteFiles(peer.id)}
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
                  ? `${t('remote.waitingConfirm', { name: peer.name })} · ${t('format.seconds', { n: accessLeft })}`
                  : accessActive
                    ? t('chat.openRemoteFiles')
                    : peer.online
                      ? t('chat.remoteFiles')
                      : t('chat.peerOffline')}
              </TooltipContent>
            </Tooltip>
          )}
          {accessActive && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.disconnectRemote')}
                  className="chat-stop-icon"
                  onClick={() => onStopRemoteAccess(peer.id)}
                >
                  <CircleStop size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.disconnectRemote')}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('chat.searchHistory')}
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
            <TooltipContent>{t('chat.search')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('chat.clearCurrentHistory')}
                disabled={!messages.length}
                onClick={() => setClearOpen(true)}
              >
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.clearHistory')}</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {searchOpen && (
        <div className="chat-search-bar">
          <Search size={15} className="chat-search-icon" />
          <input
            autoFocus
            className="chat-search-input"
            value={searchQuery}
            placeholder={t('chat.searchHistory')}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearchOpen(false)
                setSearchQuery('')
              }
            }}
          />
          {searchActive && <span className="chat-search-count">{t('chat.searchResultCount', { count: searchCount })}</span>}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('chat.closeSearch')}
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
      {accessPending && (
        <div className="chat-access-countdown" role="status" aria-live="polite">
          <Loader2 size={15} className="spin" />
          <span className="chat-access-countdown-text">
            {t('remote.waitingConfirm', { name: peer.name })}
          </span>
          <span className="chat-access-countdown-time">
            {t('format.seconds', { n: accessLeft })}
          </span>
          <button
            type="button"
            className="chat-access-countdown-cancel"
            onClick={() => onStopRemoteAccess(peer.id)}
          >
            {t('remote.cancelRequest')}
          </button>
        </div>
      )}
      <div
        className="messages"
        ref={scrollRef}
        role="log"
        aria-label={t('chat.chatWith', { name: peer.name })}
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
              {loadingMore ? t('chat.loading') : t('chat.loadEarlier')}
            </button>
          </div>
        )}
        {messages.length === 0 && notices.length === 0 ? (
          <div className="chat-empty">
            <p>{t('chat.noMessages')}</p>
            <span>{t('chat.noMessagesHint')}</span>
          </div>
        ) : visibleGroups.length === 0 && (searchActive || notices.length === 0) ? (
          <div className="chat-empty">
            <p>{t('chat.noMatches')}</p>
            <span>{t('chat.tryAnotherKeyword')}</span>
          </div>
        ) : (
          streamEntries.map((entry) =>
            'notice' in entry ? (
              <div key={entry.key} className="chat-system-notice" role="status">
                <span>{entry.notice.text}</span>
              </div>
            ) : Array.isArray(entry.group) ? (
              <FileGroupItem
                key={entry.key}
                files={entry.group}
                selfName={self.nickname}
                onOpen={onOpen}
                onOpenImage={openImage}
                onDownload={onDownload}
                onShareFile={(file) => void sendToDevice([file])}
                onDelete={onDelete}
                onToggleStar={onToggleStar}
                onNativeDrag={onNativeDrag}
                onSend={() => void sendToDevice(entry.group as ChatMessage[])}
              />
            ) : (
              <MessageItem
                key={entry.key}
                message={entry.group}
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
          {unreadMessage.count > 1
            ? t('chat.newMessagesCount', { count: unreadMessage.count })
            : t('chat.newMessages')}
        </button>
      )}
      {dragging && !dropOverComposer && (
        <div className="drop-overlay">
          <div>
            <IconPaperclip size={28} />
            <span>{t('chat.dropToPending')}</span>
          </div>
        </div>
      )}
      </div>

      <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
        {pendingFiles.length > 0 && (
          <div className="composer-previews" role="list" aria-label={t('chat.pendingPreview')}>
            <button
              type="button"
              className="previews-collapse-btn"
              aria-label={previewsCollapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
              onClick={() => setPreviewsCollapsed((v) => !v)}
              title={previewsCollapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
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
                  aria-label={t('chat.remove')}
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
          title={t('chat.resizeComposer')}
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
                  <span>{t('chat.dropToSend')}</span>
                </div>
              </div>
            )}
            {richMode ? (
              <div
                ref={richInputRef}
                className="composer-input composer-rich-input"
                role="textbox"
                aria-multiline="true"
                aria-label={peer.online ? t('chat.sendTo', { name: peer.name }) : t('chat.sendToOffline', { name: peer.name })}
                contentEditable
                suppressContentEditableWarning
                onDragOver={handleComposerDragOver}
                onDrop={handleComposerDrop}
                onClick={handleRichClick}
                data-placeholder={
                  peer.online
                    ? t('chat.composerPlaceholder', { name: peer.name })
                    : t('chat.composerOffline')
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
                      onShowToast?.(t('chat.imagePreparing'))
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
              aria-label={peer.online ? t('chat.sendTo', { name: peer.name }) : t('chat.sendToOffline', { name: peer.name })}
              placeholder={
                peer.online
                  ? t('chat.composerPlaceholder', { name: peer.name })
                  : t('chat.composerOffline')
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
                    onShowToast?.(t('chat.imagePreparing'))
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
                    aria-label={richMode ? t('chat.switchToText') : t('chat.switchToRich')}
                    aria-pressed={richMode}
                    onClick={() => setRichMode((prev) => !prev)}
                  >
                    {richMode ? <AlignLeft size={19} /> : <Type size={19} />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {richMode ? t('chat.switchToText') : t('chat.switchToRich')}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="send-attach-btn"
                    size="icon"
                    aria-label={t('chat.sendFiles')}
                    onClick={pickAndPreview}
                    disabled={!peer.online}
                  >
                    <IconPaperclip size={19} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('chat.sendFiles')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    className="send-btn"
                    size="icon"
                    disabled={!(canSend || canSendPending)}
                    aria-label={canSendPending ? t('chat.sendFileCount', { count: pendingFiles.length }) : t('common.send')}
                    onClick={() => {
                      if (canSendPending) submitPending()
                      else submit()
                    }}
                  >
                    <IconSend size={19} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {canSendPending ? t('chat.sendFileCount', { count: pendingFiles.length }) : canSend ? t('common.send') : t('chat.cannotSend')}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </footer>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('chat.clearHistoryTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('chat.clearHistoryDesc', { name: peer.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onClear(peer.id)
                setClearOpen(false)
              }}
            >
              {t('chat.clear')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
