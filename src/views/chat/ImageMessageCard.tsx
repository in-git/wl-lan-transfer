import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { Copy, FolderOpen, QrCode, Save, Star, Trash2, Undo2 } from 'lucide-react'
import IconActionBar from '../../components/ui/icon-action-bar'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface ImageMessageCardProps {
  message: ChatMessage
  missing: boolean
  onOpenImage: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onReveal: (path: string) => void
  onCopyImage: (path: string) => void
  onShowQr: () => void
  onToggleFavorite: (id: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  /** 图片加载失败时由消息层回退到普通文件卡 */
  onLoadFailed: () => void
}

/** 图片消息：自适应大图 + 尺寸角标 + 悬浮操作栏 */
export default function ImageMessageCard({
  message,
  missing,
  onOpenImage,
  onSaveAs,
  onReveal,
  onCopyImage,
  onShowQr,
  onToggleFavorite,
  onDelete,
  onNativeDrag,
  onLoadFailed,
}: ImageMessageCardProps) {
  const t = useT()
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => setImageSize(null), [message.filePath])

  return (
    <div className="chat-image-stack">
      <div
        className="chat-image-only"
        role="button"
        tabIndex={0}
        aria-label={t('chat.openImageWithViewer')}
        draggable={Boolean(message.filePath && !missing)}
        onDragStart={(event) => {
          if (!message.filePath || missing) return
          event.preventDefault()
          onNativeDrag(message.filePath, false)
        }}
        onClick={() => onOpenImage(message.filePath as string)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            if (event.target !== event.currentTarget) return
            event.preventDefault()
            onOpenImage(message.filePath as string)
          }
        }}
      >
        <img
          className="chat-image"
          src={convertFileSrc(message.filePath as string)}
          alt={message.fileName ?? t('chat.imageAlt')}
          draggable={false}
          onLoad={(event) => {
            const image = event.currentTarget
            setImageSize({ width: image.naturalWidth, height: image.naturalHeight })
          }}
          onError={onLoadFailed}
        />
        {imageSize && (
          <span className="chat-image-size">
            {imageSize.width} × {imageSize.height}
          </span>
        )}
      </div>
      <IconActionBar
        actions={[
          {
            icon: Save,
            label: t('chat.saveAs'),
            tooltip: t('chat.saveAs'),
            onClick: () => onSaveAs(message.filePath as string, message.fileName ?? undefined),
          },
          {
            icon: FolderOpen,
            label: t('chat.showInFolder'),
            tooltip: t('chat.showInFolder'),
            onClick: () => onReveal(message.filePath as string),
          },
          {
            icon: Copy,
            label: t('chat.copyImage'),
            tooltip: t('chat.copyImage'),
            onClick: () => onCopyImage(message.filePath as string),
          },
          {
            icon: QrCode,
            label: t('chat.qrCode'),
            tooltip: t('chat.qrCode'),
            onClick: onShowQr,
          },
          {
            icon: Star,
            iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
            label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
            tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
            onClick: () => onToggleFavorite(message.id),
            className: message.favorited ? 'starred' : undefined,
          },
          ...(message.direction === 'out' && !message.favorited
            ? [
                {
                  icon: Undo2,
                  label: t('chat.recall'),
                  tooltip: t('chat.recall'),
                  onClick: () => onDelete(message.id, message.peerId, true),
                },
              ]
            : []),
          ...(message.direction !== 'out' && !message.favorited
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
    </div>
  )
}
