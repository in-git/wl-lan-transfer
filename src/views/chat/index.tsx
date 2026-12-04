import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { AlignLeft, ChevronDown, ChevronUp, Trash2, Type, X } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import Avatar from '../../components/Avatar'
import FileGroupItem from './FileGroupItem'
import MessageItem from './MessageItem'
import FileTypeIcon from '../../components/FileTypeIcon'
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
import { handlePasteFiles, type PendingFile } from './paste-files'
import type { ChatMessage, ConversationTarget, DropRequest, SelfInfo } from '../../types'

const HEIGHT_KEY = 'lanlink.composerHeight'
const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
const DEFAULT_HEIGHT = 262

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
  onClear: (peerId: string) => void
  onShowToast?: (msg: string) => void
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
  onClear,
  onShowToast,
}: ChatViewProps) {
  const [text, setText] = useState('')
  const [richMode, setRichMode] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())
  const [pastePreparing, setPastePreparing] = useState(false)
  const [previewsCollapsed, setPreviewsCollapsed] = useState(false)
  const [unreadMessage, setUnreadMessage] = useState<{ id: string; count: number } | null>(null)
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
  peerIdRef.current = peer.id
  pendingFilesRef.current = pendingFiles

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
    if (richInputRef.current) richInputRef.current.innerHTML = ''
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
    const scrollToBottom = () => { el.scrollTop = el.scrollHeight }
    scrollToBottom()
    const frame = requestAnimationFrame(scrollToBottom)
    const timer = window.setTimeout(scrollToBottom, 100)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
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

  const canSend = peer.online && !pastePreparing && text.trim().length > 0
  const canSendPending = peer.online && !pastePreparing && pendingFiles.length > 0
  const messageGroups = groupFileMessages(messages)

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

  const handleComposerDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    const types = event.dataTransfer?.types
    if (!types) return
    if (types.includes('application/x-lanlink-files') || types.includes('Files')) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleComposerDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const transfer = event.dataTransfer
    if (!transfer) return
    const internal = transfer.types.includes('application/x-lanlink-files')
    const hasFiles =
      Array.from(transfer.items).some((item) => item.kind === 'file') ||
      (transfer.files?.length ?? 0) > 0
    if (!internal && !hasFiles) return
    event.preventDefault()
    event.stopPropagation()
    if (!peer.online) return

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
    if (handled || !internal) return

    // dataTransfer 里没有 File 对象时，退回用内部路径直接加入待发送区
    try {
      const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
      if (!Array.isArray(paths) || paths.length === 0) return
      void (async () => {
        const added = await buildPending(paths)
        appendPending(added, peer.id)
        if (added.length > 0) onShowToast?.(`已添加 ${added.length} 个文件到待发送`)
      })()
    } catch { /* ignore */ }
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

  const submit = () => {
    const value = text.trim()
    if (pastePreparing || !value || !peer.online) return
    setText('')
    if (richInputRef.current) richInputRef.current.innerHTML = ''
    onSendText(value, richMode)
  }

  // 切换到富文本模式时，把已有文本同步进 contentEditable
  useEffect(() => {
    if (!richMode) return
    const el = richInputRef.current
    if (el && el.innerText.replace(/\n$/, '') !== text) el.innerText = text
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
              {peer.online ? `在线 · IP ${peer.ip}:${peer.port}` : '离线 · 仅可查看历史消息'}
            </div>
          </div>
        </div>
        <div className="chat-actions">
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
        ) : (
          messageGroups.map((group, index) =>
            Array.isArray(group) ? (
              <FileGroupItem
                key={group[0].id}
                files={group}
                selfName={self.nickname}
                onOpen={onOpen}
                onReveal={onReveal}
                onDownload={onDownload}
                onDelete={onDelete}
                onToggleStar={onToggleStar}
                onNativeDrag={onNativeDrag}
              />
            ) : (
              <MessageItem
                key={group.id ?? index}
                message={group}
                selfName={self.nickname}
                onOpen={onOpen}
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
          <div
            className="textarea-wrap"
            onDragOver={handleComposerDragOver}
            onDrop={handleComposerDrop}
          >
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
                aria-label={peer.online ? `发送给 ${peer.name}` : '对方已离线'}
                aria-disabled={!peer.online}
                contentEditable={peer.online}
                suppressContentEditableWarning
                data-placeholder={
                  peer.online ? `发送给 ${peer.name}（Enter 发送，Shift+Enter 换行）` : '对方已离线'
                }
                onInput={(event) => {
                  const value = event.currentTarget.innerText.replace(/\n$/, '')
                  // 清空后浏览器可能残留 <br>，手动清空以恢复占位提示
                  if (!value) event.currentTarget.innerHTML = ''
                  setText(value)
                }}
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
                  if (handled) {
                    event.preventDefault()
                    return
                  }
                  // 文件已交给待发送区；纯文本仍保持原有行为，只插入纯文本
                  event.preventDefault()
                  const plain = event.clipboardData?.getData('text/plain') ?? ''
                  if (plain) document.execCommand('insertText', false, plain)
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
            ) : (
            <textarea
              className="composer-input"
              value={text}
              disabled={!peer.online}
              rows={1}
              aria-label={peer.online ? `发送给 ${peer.name}` : '对方已离线'}
              placeholder={peer.online ? `发送给 ${peer.name}（Enter 发送，Shift+Enter 换行）` : '对方已离线'}
              onChange={(event) => setText(event.target.value)}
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
