import { useEffect, useRef, useState, type PointerEvent } from 'react'
import Avatar from './Avatar'
import MessageItem from './MessageItem'
import { IconBack, IconFolder, IconPaperclip, IconSend } from './Icons'
import { Button } from './ui/button'
import { Textarea } from './ui/textarea'
import type { ChatMessage, ConversationTarget, SelfInfo } from '../types'

const HEIGHT_KEY = 'lanlink.composerHeight'
const MIN_HEIGHT = 120

interface ChatPanelProps {
  peer: ConversationTarget
  self: SelfInfo
  messages: ChatMessage[]
  dragging: boolean
  onBack: () => void
  onSendText: (text: string) => void
  onPickFiles: () => void
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onOpenDownloadDir: () => void
  onOpenUrl: (url: string) => void
}

export default function ChatPanel({
  peer,
  self,
  messages,
  dragging,
  onBack,
  onSendText,
  onPickFiles,
  onOpen,
  onReveal,
  onOpenDownloadDir,
  onOpenUrl,
}: ChatPanelProps) {
  const [text, setText] = useState('')
  const [composerHeight, setComposerHeight] = useState(() => {
    const saved = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= MIN_HEIGHT ? Math.min(saved, 360) : 120
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const heightRef = useRef(composerHeight)
  const drag = useRef<{ y: number; height: number } | null>(null)

  useEffect(() => {
    setText('')
    const el = scrollRef.current
    if (el) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight })
  }, [peer.id])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [messages.length])

  useEffect(() => {
    const onResize = () => {
      const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
      if (heightRef.current > limit) {
        heightRef.current = limit
        setComposerHeight(limit)
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const canSend = peer.online && text.trim().length > 0

  const submit = () => {
    const value = text.trim()
    if (!value || !peer.online) return
    setText('')
    onSendText(value)
  }

  const beginResize = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { y: event.clientY, height: heightRef.current }
    document.body.classList.add('composer-resizing')
  }

  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
    const next = Math.max(
      MIN_HEIGHT,
      Math.min(limit, drag.current.height + drag.current.y - event.clientY),
    )
    heightRef.current = next
    setComposerHeight(next)
  }

  const endResize = () => {
    if (!drag.current) return
    drag.current = null
    document.body.classList.remove('composer-resizing')
    localStorage.setItem(HEIGHT_KEY, String(Math.round(heightRef.current)))
  }

  return (
    <section className="chat-panel">
      <header className="chat-header">
        <Button variant="ghost" size="icon" className="chat-back" aria-label="返回设备列表" onClick={onBack}>
          <IconBack size={22} />
        </Button>
        <div className="chat-peer">
          <Avatar name={peer.name} size={42} status={peer.online ? 'online' : 'offline'} />
          <div>
            <div className="chat-peer-name">{peer.name}</div>
            <div className="chat-peer-sub">
              {peer.online ? `在线 · ${peer.ip}:${peer.port}` : '离线 · 仅可查看历史消息'}
            </div>
          </div>
        </div>
        <div className="chat-actions">
          <Button variant="ghost" size="icon" aria-label="打开接收目录" onClick={onOpenDownloadDir}>
            <IconFolder size={17} />
          </Button>
        </div>
      </header>

      <div className="messages" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p>还没有消息</p>
            <span>发送第一句话，或直接把文件拖进窗口</span>
          </div>
        ) : (
          messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              selfName={self.nickname}
              onOpen={onOpen}
              onReveal={onReveal}
              onOpenUrl={onOpenUrl}
            />
          ))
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
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
        >
          <span />
        </div>
        <div className="composer-toolbar">
          <Button
            variant="ghost"
            size="icon"
            aria-label="发送文件"
            onClick={onPickFiles}
            disabled={!peer.online}
          >
            <IconPaperclip size={17} />
          </Button>
          <Button variant="ghost" size="icon" aria-label="接收目录" onClick={onOpenDownloadDir}>
            <IconFolder size={17} />
          </Button>
          {!peer.online && <span className="offline-tip">对方已离线，暂时无法发送</span>}
        </div>
        <div className="composer-row">
          <div className="textarea-wrap">
            <Textarea
              className="composer-textarea"
              value={text}
              disabled={!peer.online}
              placeholder={peer.online ? `发送给 ${peer.name}，Enter 发送 / Shift+Enter 换行` : '对方已离线'}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  submit()
                }
              }}
            />
            <Button
              className="send-btn"
              size="icon"
              disabled={!canSend}
              aria-label="发送"
              onClick={submit}
            >
              <IconSend size={19} />
            </Button>
          </div>
        </div>
      </footer>
    </section>
  )
}
