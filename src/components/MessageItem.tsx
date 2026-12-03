import { Copy, Download, Trash2, Undo2 } from 'lucide-react'
import Avatar from './Avatar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './ui/context-menu'
import {
  IconArchive,
  IconCode,
  IconFile,
  IconImage,
  IconMusic,
  IconVideo,
} from './Icons'
import { fileExt, fileKind, formatSize, formatTime } from '../lib/format'
import { parseLinkText } from '../lib/linkPreview'
import type { ChatMessage } from '../types'

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDownload: (path: string) => void
  onCancelReceive: (id: string, peerId: string) => void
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
  onDelete,
  onDownload,
  onCancelReceive,
}: MessageItemProps) {
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.ts)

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

  const menu = (
    <ContextMenuContent>
      <ContextMenuItem disabled={!copyValue} onSelect={() => void copy()}>
        <Copy size={14} />
        复制
      </ContextMenuItem>
      {message.kind !== 'text' && (
        <ContextMenuItem
          disabled={!message.filePath}
          onSelect={() => {
            if (message.filePath) onDownload(message.filePath)
          }}
        >
          <Download size={14} />
          下载
        </ContextMenuItem>
      )}
      {(isOut || message.kind !== 'text') && <ContextMenuSeparator />}
      {isOut && (
        <ContextMenuItem onSelect={() => onDelete(message.id, message.peerId, true)}>
          <Undo2 size={14} />
          撤回
        </ContextMenuItem>
      )}
      <ContextMenuItem
        destructive
        onSelect={() => onDelete(message.id, message.peerId, false)}
      >
        <Trash2 size={14} />
        删除
      </ContextMenuItem>
    </ContextMenuContent>
  )

  if (message.kind === 'text') {
    const parts = parseLinkText(message.text ?? '')
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            {displayName} · {time}
          </div>
          <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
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
          </div>
        </div>
      </div>
        </ContextMenuTrigger>
        {menu}
      </ContextMenu>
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
    <ContextMenu>
      <ContextMenuTrigger asChild>
    <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {time}
        </div>
        <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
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
              {inProgress && !isOut && (
                <div className="file-actions">
                  <button
                    className="cancel-receive"
                    onClick={() => onCancelReceive(message.id, message.peerId)}
                  >
                    取消接收
                  </button>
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
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>
  )
}
