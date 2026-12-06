import type { CSSProperties, DragEvent, MouseEvent, ReactNode } from 'react'
import { Download, QrCode, Share2, Star } from 'lucide-react'
import FileActions, { type FileAction } from './FileActions'
import { FilePreviewTile } from './FilePreview'
import FileTypeIcon, { resolveFileIcon } from './FileTypeIcon'
import { ContextMenu, ContextMenuTrigger } from './ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { fileKind, formatSize } from '../lib/format'
import type { ChatMessage } from '../types'

interface FileTileProps {
  file: ChatMessage
  missing?: boolean
  variant?: 'grid' | 'card'
  meta?: ReactNode
  starred?: boolean
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload?: (path: string) => void
  onShare?: () => void
  onShowQr?: () => void
  onShowDetails?: () => void
  onToggleStar?: () => void
  onNativeDrag?: (path: string) => void
  className?: string
  contextMenu?: ReactNode
  children?: ReactNode
}

export default function FileTile({
  file,
  missing = false,
  variant = 'grid',
  meta,
  starred = true,
  onOpen,
  onOpenImage,
  onDownload,
  onShare,
  onShowQr,
  onShowDetails,
  onToggleStar,
  onNativeDrag,
  className,
  contextMenu,
  children,
}: FileTileProps) {
  const kind = fileKind(file.fileName)
  const isImage = kind === 'image'
  const isMedia = isImage || kind === 'video'
  const canOpen = Boolean(file.filePath && !missing)
  const tint: CSSProperties | undefined = isMedia
    ? undefined
    : { background: `color-mix(in srgb, ${resolveFileIcon(file.fileName).color} 12%, var(--panel))` }
  const open = () => {
    if (!canOpen || !file.filePath) {
      onShowDetails?.()
      return
    }
    if (isImage) {
      onOpenImage(file.filePath)
    } else {
      onOpen(file.filePath)
    }
  }

  const cardActions: FileAction[] = []
  if (onDownload && file.filePath) {
    cardActions.push({
      icon: Download,
      label: '下载',
      tooltip: '下载',
      onClick: () => onDownload(file.filePath as string),
    })
  }
  if (onShare) {
    cardActions.push({ icon: Share2, label: '分享', tooltip: '分享到设备', onClick: onShare })
  }
  if (onShowQr) {
    cardActions.push({ icon: QrCode, label: '二维码', tooltip: '二维码', onClick: onShowQr })
  }

  const rootProps = {
    className: `file-tile file-tile-${variant}${isMedia ? ' is-media' : ''}${className ? ` ${className}` : ''}`,
    style: tint,
    draggable: canOpen && Boolean(onNativeDrag),
    onDragStart: (event: DragEvent<HTMLDivElement>) => {
      if (!canOpen || !file.filePath || !onNativeDrag) return
      event.preventDefault()
      onNativeDrag(file.filePath)
    },
    ...(contextMenu
      ? { onContextMenu: (event: MouseEvent<HTMLDivElement>) => event.stopPropagation() }
      : {}),
  }

  const withContextMenu = (node: ReactNode) =>
    contextMenu ? (
      <ContextMenu>
        <ContextMenuTrigger asChild>{node}</ContextMenuTrigger>
        {contextMenu}
      </ContextMenu>
    ) : (
      node
    )

  if (variant === 'card') {
    const starNode = onToggleStar ? (
      <button
        type="button"
        className={`file-tile-star${starred ? ' is-on' : ''}`}
        aria-label={starred ? '取消星标' : '标记为重要'}
        onClick={(event) => {
          event.stopPropagation()
          onToggleStar()
        }}
      >
        <Star size={14} fill={starred ? 'currentColor' : 'none'} />
      </button>
    ) : null

    if (isMedia) {
      return withContextMenu(
        <div {...rootProps}>
          <div className="file-tile-card-media">
            {canOpen ? (
              <FilePreviewTile
                path={file.filePath as string}
                fileName={file.fileName}
                className="file-tile-card-preview file-preview-card"
                onPreview={open}
                compact
              />
            ) : (
              <span className="file-tile-card-media-empty">
                <FileTypeIcon fileName={file.fileName} size={34} />
              </span>
            )}
            <div className="file-tile-card-overlay">
              <button type="button" className="file-tile-card-info" onClick={open}>
                <span className="file-tile-name">{file.fileName ?? '未命名文件'}</span>
                <span className="file-tile-sub">
                  {formatSize(file.fileSize)}
                  {meta ? <span className="file-tile-sub-meta"> · {meta}</span> : null}
                </span>
              </button>
            </div>
            {cardActions.length > 0 && (
              <div className="file-tile-card-actions is-overlay">
                <FileActions actions={cardActions} />
              </div>
            )}
            {starNode}
            {children}
          </div>
        </div>,
      )
    }

    return withContextMenu(
      <div {...rootProps}>
        <div className="file-tile-card-media">
          <button type="button" className="file-tile-card-cover" onClick={open}>
            <FileTypeIcon fileName={file.fileName} size={56} />
          </button>
          <div className="file-tile-card-overlay">
            <button type="button" className="file-tile-card-info" onClick={open}>
              <span className="file-tile-name">{file.fileName ?? '未命名文件'}</span>
              <span className="file-tile-sub">
                {formatSize(file.fileSize)}
                {meta ? <span className="file-tile-sub-meta"> · {meta}</span> : null}
              </span>
            </button>
          </div>
          {cardActions.length > 0 && (
            <div className="file-tile-card-actions is-overlay">
              <FileActions actions={cardActions} />
            </div>
          )}
          {starNode}
          {children}
        </div>
      </div>,
    )
  }

  return withContextMenu(
    <div {...rootProps}>
      {isMedia ? (
        canOpen ? (
          <FilePreviewTile
            path={file.filePath as string}
            fileName={file.fileName}
            className="file-tile-media"
            onPreview={open}
            compact
          />
        ) : (
          <button type="button" className="file-tile-fallback" onClick={() => onShowDetails?.()}>
            <FileTypeIcon fileName={file.fileName} size={34} />
          </button>
        )
      ) : (
        <button type="button" className="file-tile-main" onClick={open}>
          <FileTypeIcon fileName={file.fileName} size={34} />
          <span className="file-tile-name">{file.fileName ?? '未命名文件'}</span>
          <span className="file-tile-size">{formatSize(file.fileSize)}</span>
        </button>
      )}
      {canOpen && (onDownload || onShare || onShowQr) && (
        <span className="file-tile-tools">
          {onDownload && file.filePath && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="file-tile-tool-btn"
                  aria-label={`下载 ${file.fileName}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onDownload(file.filePath as string)
                  }}
                >
                  <Download size={12} />
                </button>
              </TooltipTrigger>
              <TooltipContent>下载</TooltipContent>
            </Tooltip>
          )}
          {onShare && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="file-tile-tool-btn"
                  aria-label={`分享 ${file.fileName}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onShare()
                  }}
                >
                  <Share2 size={12} />
                </button>
              </TooltipTrigger>
              <TooltipContent>分享</TooltipContent>
            </Tooltip>
          )}
          {onShowQr && file.filePath && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="file-tile-tool-btn"
                  aria-label={`二维码 ${file.fileName}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    onShowQr()
                  }}
                >
                  <QrCode size={12} />
                </button>
              </TooltipTrigger>
              <TooltipContent>二维码</TooltipContent>
            </Tooltip>
          )}
        </span>
      )}
      {children}
    </div>,
  )
}
