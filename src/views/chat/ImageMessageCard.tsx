import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { Copy, FolderOpen, QrCode, Save, Star, Trash2, Undo2 } from 'lucide-react'
import IconActionBar, { type IconAction } from '../../components/ui/icon-action-bar'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface ImageMessageCardProps {
  message: ChatMessage
  /** SVG 文本等没有本地文件的图片直接传图片地址，文件图片默认由 filePath 转换 */
  src?: string
  missing?: boolean
  onOpenImage?: (path: string) => void
  onSaveAs?: (path: string, fileName?: string) => void
  onReveal?: (path: string) => void
  onCopyImage?: (path: string) => void
  onShowQr?: () => void
  /** 无本地文件路径时，由调用方把图片写入剪贴板 */
  onCopySource?: () => void | Promise<void>
  onToggleFavorite: (id: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
  /** 图片加载失败时由消息层回退 */
  onLoadFailed?: () => void
}

/** 图片消息：自适应大图 + 尺寸角标 + 悬浮操作栏，文件图片与 SVG 文本共用 */
export default function ImageMessageCard({
  message,
  src,
  missing = false,
  onOpenImage,
  onSaveAs,
  onReveal,
  onCopyImage,
  onShowQr,
  onCopySource,
  onToggleFavorite,
  onDelete,
  onNativeDrag,
  onLoadFailed,
}: ImageMessageCardProps) {
  const t = useT()
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)
  const filePath = message.filePath ?? null
  const hasFile = Boolean(filePath && !missing)
  const imageSrc = src ?? (filePath ? convertFileSrc(filePath) : '')
  const canOpen = hasFile && Boolean(onOpenImage)
  const canDrag = hasFile && Boolean(onNativeDrag)

  useEffect(() => setImageSize(null), [imageSrc])

  const openImage = () => {
    if (!canOpen || !filePath) return
    onOpenImage?.(filePath)
  }

  const actions: IconAction[] = []
  if (hasFile && filePath) {
    if (onSaveAs) {
      actions.push({
        icon: Save,
        label: t('chat.saveAs'),
        tooltip: t('chat.saveAs'),
        onClick: () => onSaveAs(filePath, message.fileName ?? undefined),
      })
    }
    if (onReveal) {
      actions.push({
        icon: FolderOpen,
        label: t('chat.showInFolder'),
        tooltip: t('chat.showInFolder'),
        onClick: () => onReveal(filePath),
      })
    }
    if (onCopyImage) {
      actions.push({
        icon: Copy,
        label: t('chat.copyImage'),
        tooltip: t('chat.copyImage'),
        onClick: () => onCopyImage(filePath),
      })
    }
    if (onShowQr) {
      actions.push({
        icon: QrCode,
        label: t('chat.qrCode'),
        tooltip: t('chat.qrCode'),
        onClick: onShowQr,
      })
    }
  } else if (onCopySource) {
    actions.push({
      icon: Copy,
      label: t('chat.copyImage'),
      tooltip: t('chat.copyImage'),
      onClick: () => void onCopySource(),
    })
  }
  actions.push({
    icon: Star,
    iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
    label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
    tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
    onClick: () => onToggleFavorite(message.id),
    className: message.favorited ? 'starred' : undefined,
  })
  if (message.direction === 'out' && !message.favorited) {
    actions.push({
      icon: Undo2,
      label: t('chat.recall'),
      tooltip: t('chat.recall'),
      onClick: () => onDelete(message.id, message.peerId, true),
    })
  }
  if (message.direction !== 'out' && !message.favorited) {
    actions.push({
      icon: Trash2,
      label: t('common.delete'),
      tooltip: t('common.delete'),
      onClick: () => onDelete(message.id, message.peerId, false),
      className: 'destructive',
    })
  }

  return (
    <div className="chat-image-stack">
      <div
        className={`chat-image-only${canOpen ? '' : ' chat-svg-image'}`}
        role={canOpen ? 'button' : undefined}
        tabIndex={canOpen ? 0 : undefined}
        aria-label={canOpen ? t('chat.openImageWithViewer') : undefined}
        draggable={canDrag}
        onDragStart={(event) => {
          if (!canDrag || !filePath) return
          event.preventDefault()
          onNativeDrag?.(filePath, false)
        }}
        onClick={canOpen ? openImage : undefined}
        onKeyDown={(event) => {
          if (!canOpen) return
          if (event.key === 'Enter' || event.key === ' ') {
            if (event.target !== event.currentTarget) return
            event.preventDefault()
            openImage()
          }
        }}
      >
        <img
          className="chat-image"
          src={imageSrc}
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
      <IconActionBar actions={actions} />
    </div>
  )
}
