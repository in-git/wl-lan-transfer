import type { CSSProperties, DragEvent, ReactNode } from 'react'
import { Maximize2, Star } from 'lucide-react'
import { FilePreviewTile } from './FilePreview'
import FileTypeIcon, { resolveFileIcon } from './FileTypeIcon'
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
  onShowDetails?: () => void
  onToggleStar?: () => void
  onNativeDrag?: (path: string) => void
  className?: string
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
  onShowDetails,
  onToggleStar,
  onNativeDrag,
  className,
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

  const rootProps = {
    className: `file-tile file-tile-${variant}${isMedia ? ' is-media' : ''}${className ? ` ${className}` : ''}`,
    style: tint,
    draggable: canOpen && Boolean(onNativeDrag),
    onDragStart: (event: DragEvent<HTMLDivElement>) => {
      if (!canOpen || !file.filePath || !onNativeDrag) return
      event.preventDefault()
      onNativeDrag(file.filePath)
    },
  }

  if (variant === 'card') {
    return (
      <div {...rootProps}>
        {isMedia && canOpen && (
          <FilePreviewTile
            path={file.filePath as string}
            fileName={file.fileName}
            className="file-tile-card-preview"
            onPreview={open}
            compact
          />
        )}
        <button type="button" className="file-tile-card-info" onClick={open}>
          {(!isMedia || !canOpen) && (
            <FileTypeIcon fileName={file.fileName} size={26} />
          )}
          <span className="file-tile-name">{file.fileName ?? '未命名文件'}</span>
          <span className="file-tile-size">{formatSize(file.fileSize)}</span>
        </button>
        {meta && <div className="file-tile-meta">{meta}</div>}
        {onToggleStar && (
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
        )}
        {children}
      </div>
    )
  }

  return (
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
            <FileTypeIcon fileName={file.fileName} size={26} />
          </button>
        )
      ) : (
        <button type="button" className="file-tile-main" onClick={open}>
          <FileTypeIcon fileName={file.fileName} size={24} />
          <span className="file-tile-name">{file.fileName ?? '未命名文件'}</span>
          <span className="file-tile-size">{formatSize(file.fileSize)}</span>
        </button>
      )}
      {isMedia && canOpen && (
        <span className="file-tile-hover">
          <Maximize2 size={15} />
          <span className="file-tile-hover-name">{file.fileName}</span>
          <span className="file-tile-hover-size">{formatSize(file.fileSize)}</span>
        </span>
      )}
      {children}
    </div>
  )
}
