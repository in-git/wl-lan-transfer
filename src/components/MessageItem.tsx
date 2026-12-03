import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Avatar from './Avatar'
import {
  IconArchive,
  IconCode,
  IconExternal,
  IconFile,
  IconImage,
  IconLink,
  IconMusic,
  IconVideo,
} from './Icons'
import { fileExt, fileKind, formatSize, formatTime } from '../lib/format'
import { firstUrl, getLinkPreview, parseLinkText } from '../lib/linkPreview'
import type { ChatMessage, LinkPreview } from '../types'

const SWIFTUI_SMOOTH = { type: 'spring' as const, stiffness: 300, damping: 20 }

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
}

function KindIcon({ kind }: { kind: string }) {
  if (kind === 'image') return <IconImage size={22} />
  if (kind === 'video') return <IconVideo size={22} />
  if (kind === 'audio') return <IconMusic size={22} />
  if (kind === 'archive') return <IconArchive size={22} />
  if (kind === 'code') return <IconCode size={22} />
  if (kind === 'doc') return <IconFile size={22} />
  return <IconFile size={22} />
}

export default function MessageItem({
  message,
  selfName,
  onOpen,
  onReveal,
  onOpenUrl,
}: MessageItemProps) {
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.ts)
  const url = message.kind === 'text' ? firstUrl(message.text ?? '') : null
  const [preview, setPreview] = useState<LinkPreview | null>(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (!url) {
      setPreview(null)
      return
    }
    let alive = true
    setPreview(null)
    getLinkPreview(url).then((result) => {
      if (alive) setPreview(result)
    })
    return () => {
      alive = false
    }
  }, [url])

  const copyValue = message.text ?? message.filePath ?? message.fileName ?? ''

  const copy = async () => {
    if (!copyValue) return
    try {
      await navigator.clipboard.writeText(copyValue)
    } catch {
      const input = document.createElement('textarea')
      input.value = copyValue
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
  }

  if (message.kind === 'text') {
    const parts = parseLinkText(message.text ?? '')
    return (
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            {displayName} · {time}
          </div>
          <div
            className={`msg-hover-zone${isOut ? ' out' : ''}`}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
          >
            <div className="bubble text-bubble" onDoubleClick={() => void copy()}>
              {parts.map((part, index) =>
                part.url ? (
                  <a
                    key={index}
                    className="bubble-link"
                    href={part.url}
                    title="在浏览器中打开"
                    onClick={(event) => {
                      event.preventDefault()
                      onOpenUrl(part.url as string)
                    }}
                  >
                    {part.text}
                  </a>
                ) : (
                  <span key={index}>{part.text}</span>
                ),
              )}
            </div>
            <AnimatePresence>
              {preview && hovered && (
                <motion.button
                  className={`link-popover${isOut ? ' out' : ''}`}
                  title="在浏览器中打开"
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.98 }}
                  transition={SWIFTUI_SMOOTH}
                  onClick={() => onOpenUrl(preview.url)}
                >
                  <span className={`link-thumb${preview.image ? ' has-image' : ''}`}>
                    {preview.image ? <img src={preview.image} alt="" /> : <IconLink size={22} />}
                  </span>
                  <span className="link-main">
                    <span className="link-site">{preview.siteName}</span>
                    <span className="link-title">{preview.title}</span>
                    {preview.description && <span className="link-desc">{preview.description}</span>}
                    <span className="link-url">{preview.url}</span>
                  </span>
                  <span className="link-external">
                    <IconExternal size={15} />
                  </span>
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    )
  }

  const size = message.fileSize ?? 0
  const transferred = message.transferred ?? (message.status === 'done' ? size : 0)
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : message.status === 'done'
        ? 100
        : 0
  const inProgress = message.status === 'sending' || message.status === 'receiving'
  const statusText =
    message.status === 'done'
      ? '传输完成'
      : message.status === 'failed'
        ? isOut
          ? '发送失败'
          : '接收失败'
        : message.status === 'sending'
          ? `正在发送 · ${percent}%`
          : `正在接收 · ${percent}%`
  const kind = fileKind(message.fileName)

  return (
    <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {time}
        </div>
        <div
          className={`msg-hover-zone${isOut ? ' out' : ''}`}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <div className={`file-card kind-${kind}`}>
            <div className="file-icon">
              <KindIcon kind={kind} />
            </div>
            <div className="file-main">
              <div className="file-name" title={message.fileName ?? ''}>
                {message.fileName ?? '未命名文件'}
              </div>
              <div className={`file-sub ${message.status}`}>
                {formatSize(size)} · {statusText}
              </div>
              {inProgress && (
                <div className="progress">
                  <span style={{ width: `${percent}%` }} />
                </div>
              )}
              {!inProgress && message.filePath && (
                <div className="file-actions">
                  <button onClick={() => onOpen(message.filePath as string)}>打开</button>
                  <button onClick={() => onReveal(message.filePath as string)}>打开文件夹</button>
                </div>
              )}
            </div>
            <div className="file-ext">{fileExt(message.fileName)}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
