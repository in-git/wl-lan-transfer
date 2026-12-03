import Avatar from './Avatar'
import {
  IconArchive,
  IconCode,
  IconFile,
  IconImage,
  IconMusic,
  IconVideo,
} from './Icons'
import { fileExt, fileKind, formatSize, formatTime } from '../lib/format'
import type { ChatMessage } from '../types'

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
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

export default function MessageItem({ message, selfName, onOpen, onReveal }: MessageItemProps) {
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.ts)

  if (message.kind === 'text') {
    return (
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            {displayName} · {time}
          </div>
          <div className="bubble text-bubble">{message.text}</div>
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
  )
}
