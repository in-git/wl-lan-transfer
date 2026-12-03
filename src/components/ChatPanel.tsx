import { useEffect, useRef, useState } from 'react'
import Avatar from './Avatar'
import MessageItem from './MessageItem'
import { IconFolder, IconPaperclip, IconSend } from './Icons'
import type { ChatMessage, ConversationTarget, SelfInfo } from '../types'

interface ChatPanelProps {
  peer: ConversationTarget
  self: SelfInfo
  messages: ChatMessage[]
  dragging: boolean
  onSendText: (text: string) => void
  onPickFiles: () => void
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onOpenDownloadDir: () => void
}

export default function ChatPanel({
  peer,
  self,
  messages,
  dragging,
  onSendText,
  onPickFiles,
  onOpen,
  onReveal,
  onOpenDownloadDir,
}: ChatPanelProps) {
  const [text, setText] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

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

  const canSend = peer.online && text.trim().length > 0

  const submit = () => {
    const value = text.trim()
    if (!value || !peer.online) return
    setText('')
    onSendText(value)
  }

  return (
    <section className="chat-panel">
      <header className="chat-header">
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
          <button className="icon-btn" title="打开接收目录" onClick={onOpenDownloadDir}>
            <IconFolder size={17} />
          </button>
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

      <footer className="composer">
        <div className="composer-toolbar">
          <button className="tool-btn" onClick={onPickFiles} disabled={!peer.online}>
            <IconPaperclip size={16} />
            发送文件
          </button>
          <button className="tool-btn" onClick={onOpenDownloadDir}>
            <IconFolder size={16} />
            接收目录
          </button>
          {!peer.online && <span className="offline-tip">对方已离线，暂时无法发送</span>}
        </div>
        <div className="composer-row">
          <textarea
            rows={2}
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
          <button className="send-btn" disabled={!canSend} onClick={submit}>
            <IconSend size={16} />
            发送
          </button>
        </div>
      </footer>
    </section>
  )
}
