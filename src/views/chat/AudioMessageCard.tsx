import { CircleStop, ExternalLink, FolderOpen, Pause, Play, Star, Trash2 } from 'lucide-react'
import FileActions, { type FileAction } from '../../components/file/FileActions'
import { FilePreviewTile } from '../../components/file/FilePreview'
import { fileExt, formatSize } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface AudioMessageCardProps {
  message: ChatMessage
  missing: boolean
  isOut: boolean
  peerOnline: boolean
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
}

/** 音频消息：预览瓦片 + 进度覆盖层 + 悬浮操作 */
export default function AudioMessageCard({
  message,
  missing,
  isOut,
  peerOnline,
  onOpen,
  onReveal,
  onToggleFavorite,
  onCancelReceive,
  onSetReceivePaused,
  onNativeDrag,
  onDelete,
}: AudioMessageCardProps) {
  const t = useT()
  const size = message.fileSize ?? 0
  const transferred = message.transferred ?? (message.status === 'done' ? size : 0)
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : message.status === 'done'
        ? 100
        : 0
  const inProgress =
    message.status === 'sending' || message.status === 'receiving' || message.status === 'paused'
  const showProgress = inProgress && percent < 100
  const canPause = !isOut && (message.status === 'receiving' || message.status === 'paused')
  const receivePauseActions: FileAction[] = canPause
    ? [
        {
          icon: message.status === 'paused' ? Play : Pause,
          label: message.status === 'paused' ? t('task.resume') : t('task.pause'),
          tooltip: message.status === 'paused' ? t('task.resume') : t('task.pause'),
          disabled: !peerOnline,
          onClick: () => onSetReceivePaused(message.id, message.status !== 'paused'),
        },
      ]
    : []

  return (
    <div
      className="file-card kind-audio with-preview preview-card"
      draggable={Boolean(message.filePath && !missing)}
      onDragStart={(event) => {
        if (!message.filePath || missing) return
        event.preventDefault()
        onNativeDrag(message.filePath, false)
      }}
    >
      <FilePreviewTile
        path={message.filePath as string}
        fileName={message.fileName}
        className="file-card-preview"
        onPreview={() => onOpen(message.filePath as string)}
      />
      <div className="preview-overlay">
        <span className="file-size-badge">{formatSize(size)}</span>
        {showProgress && (
          <div className="progress">
            <span style={{ width: `${percent}%` }} />
          </div>
        )}
        {inProgress && !isOut && (
          <FileActions
            as="span"
            className="preview-actions"
            actions={[
              ...receivePauseActions,
              {
                icon: CircleStop,
                label: t('chat.cancelReceive'),
                tooltip: t('chat.cancelReceive'),
                onClick: () => onCancelReceive(message.id, message.peerId),
                className: 'destructive',
              },
            ]}
          />
        )}
        {!inProgress && message.status !== 'confirm' && message.filePath && !missing && (
          <FileActions
            as="span"
            className="preview-actions"
            actions={[
              {
                icon: ExternalLink,
                label: t('common.open'),
                tooltip: t('chat.openFile'),
                onClick: () => onOpen(message.filePath as string),
              },
              {
                icon: FolderOpen,
                label: t('chat.showInFolder'),
                tooltip: t('chat.showInFolder'),
                onClick: () => onReveal(message.filePath as string),
              },
              {
                icon: Star,
                iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
                label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                onClick: () => onToggleFavorite(message.id),
                className: message.favorited ? 'starred' : '',
              },
              ...(!isOut && !message.favorited
                ? [
                    {
                      icon: Trash2,
                      label: t('common.delete'),
                      tooltip: t('common.delete'),
                      onClick: () => onDelete(message.id, message.peerId, false),
                      className: 'destructive',
                    },
                  ]
                : []),
            ]}
          />
        )}
      </div>
      <div className="file-ext">{fileExt(message.fileName)}</div>
    </div>
  )
}
