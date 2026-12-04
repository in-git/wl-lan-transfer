import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import {
  Ban,
  Copy,
  Download,
  ExternalLink,
  Save,
  FolderOpen,
  QrCode,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react'
import Avatar from '../../components/Avatar'
import FilePreviewModal, { FilePreviewTile } from '../../components/FilePreview'
import QrCodeModal from '../../components/QrCodeModal'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import FileTypeIcon from '../../components/FileTypeIcon'
import { fileExt, fileKind, formatSize, formatTime } from '../../lib/format'
import { parseLinkText } from '../../lib/linkPreview'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import type { ChatMessage } from '../../types'

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleStar: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
}

export default function MessageItem({
  message,
  selfName,
  onOpen,
  onReveal,
  onOpenUrl,
  onDelete,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleStar,
  onCancelReceive,
  onSetSendPaused,
}: MessageItemProps) {
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.senderTs || message.ts)
  const [qrOpen, setQrOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [imageLoadFailed, setImageLoadFailed] = useState(false)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => setImageLoadFailed(false), [message.filePath])
  useEffect(() => setImageSize(null), [message.filePath])

  const isFile = message.kind !== 'text'
  const isReceiving = isFile && !isOut && (message.status === 'receiving' || message.status === 'sending')
  const missingFiles = useMissingFiles(message.filePath ? [message.filePath] : [])
  const missing = Boolean(message.filePath && missingFiles.has(message.filePath))

  const copyValue = isFile
    ? `${message.fileName ?? ''}\n${message.filePath ?? ''}`.trim()
    : message.text ?? ''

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
      {!isFile && (
        <ContextMenuItem disabled={!copyValue} onSelect={() => void copy()}>
          <Copy size={14} />
          复制文本
        </ContextMenuItem>
      )}

      {isFile && (
        <>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onOpen(message.filePath)
            }}
          >
            <ExternalLink size={14} />
            打开文件
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onReveal(message.filePath)
            }}
          >
            <FolderOpen size={14} />
            所在文件夹
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onDownload(message.filePath)
            }}
          >
            <Download size={14} />
            下载
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (!missing) setQrOpen(true)
            }}
          >
            <QrCode size={14} />
            二维码
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => onToggleStar(message.id)}
          >
            <Star size={14} fill={message.starred ? 'currentColor' : 'none'} />
            {message.starred ? '取消重要文件' : '标记为重要文件'}
          </ContextMenuItem>
          {isReceiving && (
            <ContextMenuItem
              destructive
              onSelect={() => onCancelReceive(message.id, message.peerId)}
            >
              <Ban size={14} />
              取消接收
            </ContextMenuItem>
          )}
        </>
      )}

      {!message.starred && (
        <>
          <ContextMenuSeparator />
          {isOut && (
            <ContextMenuItem onSelect={() => onDelete(message.id, message.peerId, true)}>
              <Undo2 size={14} />
              撤回
            </ContextMenuItem>
          )}
          <ContextMenuItem destructive onSelect={() => onDelete(message.id, message.peerId, false)}>
            <Trash2 size={14} />
            删除
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )

  if (message.kind === 'text') {
    const parts = parseLinkText(message.text ?? '')
    return (
      <>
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
      <QrCodeModal
        open={qrOpen}
        path={message.filePath ?? null}
        title={message.fileName ?? '文件'}
        onClose={() => setQrOpen(false)}
      />
      </>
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
  const inProgress = message.status === 'sending' || message.status === 'receiving' || message.status === 'paused'
  const statusText = missing
    ? '文件已失效'
    : message.status === 'done'
      ? '传输完成'
      : message.status === 'failed'
        ? isOut
          ? '发送失败'
          : '接收失败'
        : message.status === 'paused'
          ? `已暂停 · ${percent}%`
          : message.status === 'sending'
            ? `正在发送 · ${percent}%`
            : `正在接收 · ${percent}%`
  const kind = fileKind(message.fileName)
  const canPreview = Boolean(message.filePath && !missing)
  const imageOnly =
    kind === 'image' && canPreview && message.status === 'done' && !imageLoadFailed

  return (
    <>
    <ContextMenu>
      <ContextMenuTrigger asChild>
    <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {time}
        </div>
        <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
          {imageOnly ? (
            <div className="chat-image-stack">
              <div
                className="chat-image-only"
                role="button"
                tabIndex={0}
                aria-label="预览图片"
                draggable={Boolean(message.filePath && !missing)}
                onClick={() => setPreviewOpen(true)}
                onDragStart={(event) => {
                  if (!message.filePath || missing) return
                  const path = message.filePath
                  // 阻止 WebView 自带的拖拽，让后端 CF_HDROP 原生拖拽完全接管，
                  // 这样资源管理器、画图等外部应用才能识别为真正的文件拖放。
                  event.preventDefault()
                  onNativeDrag(path, false)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    if (event.target !== event.currentTarget) return
                    event.preventDefault()
                    setPreviewOpen(true)
                  }
                }}
              >
                <img
                  className="chat-image"
                  src={convertFileSrc(message.filePath as string)}
                  alt={message.fileName ?? '图片'}
                  draggable={false}
                  onLoad={(event) => {
                    const image = event.currentTarget
                    setImageSize({ width: image.naturalWidth, height: image.naturalHeight })
                  }}
                  onError={() => setImageLoadFailed(true)}
                />
                {imageSize && (
                  <span className="chat-image-size">
                    {imageSize.width} × {imageSize.height}
                  </span>
                )}
              </div>
              <div className="chat-image-actions">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="chat-image-action"
                      aria-label="另存为"
                      onClick={() => onSaveAs(message.filePath as string, message.fileName ?? undefined)}
                    >
                      <Save size={15} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>另存为</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="chat-image-action"
                      aria-label="复制图片"
                      onClick={() => onCopyImage(message.filePath as string)}
                    >
                      <Copy size={15} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>复制图片</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="chat-image-action"
                      aria-label="二维码"
                      onClick={() => setQrOpen(true)}
                    >
                      <QrCode size={15} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>二维码</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className={`chat-image-action${message.starred ? ' starred' : ''}`}
                      aria-label={message.starred ? '取消重要文件' : '标记为重要文件'}
                      onClick={() => onToggleStar(message.id)}
                    >
                      <Star size={15} fill={message.starred ? 'currentColor' : 'none'} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{message.starred ? '取消重要文件' : '标记为重要文件'}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          ) : (
            <div
              className={`file-card kind-${kind}${canPreview ? ' with-preview' : ''}`}
              draggable={Boolean(message.filePath && !missing)}
              onDragStart={(event) => {
                if (!message.filePath || missing) return
                event.preventDefault()
                onNativeDrag(message.filePath, false)
              }}
            >
              {canPreview ? (
                <FilePreviewTile
                  path={message.filePath as string}
                  fileName={message.fileName}
                  className="file-card-preview"
                  onPreview={() => setPreviewOpen(true)}
                />
              ) : (
                <div className="file-icon file-icon-mini">
                  <FileTypeIcon fileName={message.fileName} size={18} />
                </div>
              )}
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
                {isOut && (message.status === 'sending' || message.status === 'paused') && (
                  <div className="file-actions file-actions-icons">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="file-icon-btn"
                          onClick={() => onSetSendPaused(message.id, message.status !== 'paused')}
                          aria-label={message.status === 'paused' ? '继续发送' : '暂停发送'}
                        >
                          {message.status === 'paused' ? <ExternalLink size={14} /> : <Ban size={14} />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{message.status === 'paused' ? '继续发送' : '暂停发送'}</TooltipContent>
                    </Tooltip>
                  </div>
                )}
                {inProgress && !isOut && (
                  <div className="file-actions file-actions-icons">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="file-icon-btn destructive"
                          onClick={() => onCancelReceive(message.id, message.peerId)}
                          aria-label="取消接收"
                        >
                          <Ban size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>取消接收</TooltipContent>
                    </Tooltip>
                  </div>
                )}
                {!inProgress && message.filePath && !missing && (
                  <div className="file-actions file-actions-icons">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="file-icon-btn"
                          onClick={() => onOpen(message.filePath as string)}
                          aria-label="打开"
                        >
                          <ExternalLink size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>打开文件</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="file-icon-btn"
                          onClick={() => onReveal(message.filePath as string)}
                          aria-label="所在文件夹"
                        >
                          <FolderOpen size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>所在文件夹</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className={`file-icon-btn${message.starred ? ' starred' : ''}`}
                          onClick={() => onToggleStar(message.id)}
                          aria-label={message.starred ? '取消重要文件' : '标记为重要'}
                        >
                          <Star size={14} fill={message.starred ? 'currentColor' : 'none'} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{message.starred ? '取消重要文件' : '标记为重要'}</TooltipContent>
                    </Tooltip>
                  </div>
                )}
              </div>
              <div className="file-ext">{fileExt(message.fileName)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>
    <QrCodeModal
      open={qrOpen}
      path={message.filePath ?? null}
      title={message.fileName ?? '文件'}
      onClose={() => setQrOpen(false)}
    />
    <FilePreviewModal
      open={previewOpen}
      path={message.filePath ?? null}
      fileName={message.fileName}
      fileSize={message.fileSize}
      onClose={() => setPreviewOpen(false)}
      onOpen={onOpen}
    />
    </>
  )
}
