import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Trash2 } from 'lucide-react'
import Avatar from './Avatar'
import FileGroupItem from './FileGroupItem'
import MessageItem from './MessageItem'
import { IconBack, IconFolder, IconPaperclip, IconSend } from './Icons'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { groupFileMessages } from '../lib/conversations'
import type { ChatMessage, ConversationTarget, SelfInfo } from '../types'

const HEIGHT_KEY = 'lanlink.composerHeight'
const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
const DEFAULT_HEIGHT = 262

interface ChatPanelProps {
  peer: ConversationTarget
  self: SelfInfo
  messages: ChatMessage[]
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  dragging: boolean
  onBack: () => void
  onSendText: (text: string) => void
  onPickFiles: () => void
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
}

export default function ChatPanel({
  peer,
  self,
  messages,
  hasMore,
  loadingMore,
  onLoadMore,
  dragging,
  onBack,
  onSendText,
  onPickFiles,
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
}: ChatPanelProps) {
  const [text, setText] = useState('')
  const [clearOpen, setClearOpen] = useState(false)
  const [composerHeight, setComposerHeight] = useState(() => {
    const saved = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= MIN_HEIGHT ? Math.min(saved, 360) : DEFAULT_HEIGHT
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const heightRef = useRef(composerHeight)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)

  const restoreRef = useRef<{ top: number; height: number } | null>(null)
  const lastTailRef = useRef<{ peerId: string; id: string | undefined } | null>(null)

  useEffect(() => {
    setText('')
    restoreRef.current = null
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
    } else if (lastTailRef.current?.peerId === peer.id && lastTailRef.current.id !== tailId) {
      el.scrollTop = el.scrollHeight
    }

    lastTailRef.current = { peerId: peer.id, id: tailId }
  }, [messages, peer.id])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el || !hasMore || loadingMore || el.scrollTop > 60) return
    restoreRef.current = { top: el.scrollTop, height: el.scrollHeight }
    onLoadMore()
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

  const canSend = peer.online && text.trim().length > 0
  const messageGroups = groupFileMessages(messages)

  const submit = () => {
    const value = text.trim()
    if (!value || !peer.online) return
    setText('')
    onSendText(value)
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
        {dragging && (
          <div className="drop-overlay">
            <div>
              <IconPaperclip size={28} />
              <span>松开鼠标，发送到 {peer.name}</span>
            </div>
          </div>
        )}
      </div>

      <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
        <div
          className="composer-resizer"
          title="上下拖动调整输入框高度"
          onPointerDown={beginResize}
        >
          <span />
        </div>
        <div className="composer-toolbar">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="composer-tool-btn"
                aria-label="发送文件"
                onClick={onPickFiles}
                disabled={!peer.online}
              >
                <IconPaperclip size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>发送文件</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="composer-tool-btn" aria-label="接收目录" onClick={onOpenDownloadDir}>
                <IconFolder size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>接收目录</TooltipContent>
          </Tooltip>
          {!peer.online && <span className="offline-tip">对方已离线，暂时无法发送</span>}
        </div>
        <div className="composer-row">
          <div className="textarea-wrap">
            <textarea
              className="composer-input"
              value={text}
              disabled={!peer.online}
              rows={1}
              aria-label={peer.online ? `发送给 ${peer.name}` : '对方已离线'}
              placeholder={peer.online ? `发送给 ${peer.name}` : '对方已离线'}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  submit()
                }
              }}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className="send-btn"
                  size="icon"
                  disabled={!canSend}
                  aria-label="发送"
                  onClick={submit}
                >
                  <IconSend size={19} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>发送</TooltipContent>
            </Tooltip>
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
