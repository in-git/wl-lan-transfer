import type { CSSProperties, DragEvent, MouseEvent, ReactNode } from 'react'
import { Download, QrCode, RotateCcw, Share2, Star } from 'lucide-react'
import FileActions, { type FileAction } from './FileActions'
import { FilePreviewTile } from './FilePreview'
import FileTypeIcon, { resolveFileIcon } from './FileTypeIcon'
import { ContextMenu, ContextMenuTrigger } from '../ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { fileKind, formatSize } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileTileProps {
  file: ChatMessage
  missing?: boolean
  variant?: 'grid' | 'card' | 'list'
  meta?: ReactNode
  favorited?: boolean
  onOpen?: (path: string) => void
  onOpenImage?: (path: string) => void
  onDownload?: (path: string) => void
  onShare?: () => void
  onShowQr?: () => void
  onShowDetails?: () => void
  onToggleFavorite?: () => void
  onRetry?: () => void
  onNativeDrag?: (path: string) => void
  className?: string
  contextMenu?: ReactNode
  /** 全局传输操作进行中：禁用卡片内所有按钮 */
  disabled?: boolean
  children?: ReactNode
}

export default function FileTile({
  file,
  missing = false,
  variant = 'grid',
  meta,
  favorited = true,
  onOpen,
  onOpenImage,
  onDownload,
  onShare,
  onShowQr,
  onShowDetails,
  onToggleFavorite,
  onRetry,
  onNativeDrag,
  className,
  contextMenu,
  disabled = false,
  children,
}: FileTileProps) {
  const t = useT()
  const kind = fileKind(file.fileName)
  const isImage = kind === 'image'
  const isMedia = isImage || kind === 'video'
  const canOpen = Boolean(file.filePath && !missing)
  const fileTint = isMedia ? '' : resolveFileIcon(file.fileName).color
  /** 类型色变量：非媒体卡用它给图标区上色 */
  const tintVars: CSSProperties | undefined = fileTint
    ? ({ '--file-tint': fileTint } as CSSProperties)
    : undefined
  /** 整卡染色：仅宫格变体使用，卡片变体由各自样式控制底色 */
  const tint: CSSProperties | undefined = fileTint
    ? ({
        background: `color-mix(in srgb, ${fileTint} 12%, var(--panel))`,
        '--file-tint': fileTint,
      } as CSSProperties)
    : undefined
  const open = () => {
    if (disabled) return
    if (!canOpen || !file.filePath) {
      onShowDetails?.()
      return
    }
    if (isImage) {
      onOpenImage?.(file.filePath)
    } else {
      onOpen?.(file.filePath)
    }
  }

  const cardActions: FileAction[] = []
  if (onRetry) {
    cardActions.push({
      icon: RotateCcw,
      label: t('chat.retryTransfer'),
      tooltip: t('chat.retryTransfer'),
      onClick: onRetry,
    })
  }
  if (onDownload && file.filePath) {
    cardActions.push({
      icon: Download,
      label: t('file.download'),
      tooltip: t('file.download'),
      onClick: () => onDownload(file.filePath as string),
    })
  }
  if (onShare) {
    cardActions.push({
      icon: Share2,
      label: t('file.share'),
      tooltip: t('file.shareToDevice'),
      onClick: onShare,
    })
  }
  if (onShowQr) {
    cardActions.push({
      icon: QrCode,
      label: t('file.qrCode'),
      tooltip: t('file.qrCode'),
      onClick: onShowQr,
    })
  }

  const visibleActions: FileAction[] = disabled
    ? cardActions.map((action) => ({ ...action, disabled: true }))
    : cardActions

  const rootProps = {
    className: `file-tile file-tile-${variant}${isMedia ? ' is-media' : ''}${className ? ` ${className}` : ''}`,
    // 卡片变体由样式表分配底色（图标区着色 + 底部信息条），只注入类型色变量
    style: variant === 'list' ? undefined : variant === 'card' ? tintVars : tint,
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

  const starNode = onToggleFavorite ? (
    <button
      type="button"
      className={`file-tile-star${favorited ? ' is-on' : ''}`}
      aria-label={favorited ? t('file.unfavorite') : t('file.favorite')}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onToggleFavorite()
      }}
    >
      <Star size={14} fill={favorited ? 'currentColor' : 'none'} />
    </button>
  ) : null

  if (variant === 'card') {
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
              <button type="button" className="file-tile-card-info" disabled={disabled} onClick={open}>
                <span className="file-tile-name">{file.fileName ?? t('file.untitled')}</span>
                <span className="file-tile-sub">
                  {formatSize(file.fileSize)}
                  {meta ? <span className="file-tile-sub-meta"> · {meta}</span> : null}
                </span>
              </button>
            </div>
            {visibleActions.length > 0 || starNode ? (
              <div className="file-tile-card-actions is-inline">
                {visibleActions.length > 0 && <FileActions actions={visibleActions} />}
                {starNode}
              </div>
            ) : null}
            {children}
          </div>
        </div>,
      )
    }

    return withContextMenu(
      <div {...rootProps}>
        <div className="file-tile-card-media">
          <button type="button" className="file-tile-card-cover" disabled={disabled} onClick={open}>
            <span className="file-tile-card-badge">
              <FileTypeIcon fileName={file.fileName} size={44} />
            </span>
            <span className="file-tile-card-caption">
              <span className="file-tile-name">{file.fileName ?? t('file.untitled')}</span>
              <span className="file-tile-sub">
                {formatSize(file.fileSize)}
                {meta ? <span className="file-tile-sub-meta"> · {meta}</span> : null}
              </span>
            </span>
          </button>
          {starNode}
          {visibleActions.length > 0 && (
            <div className="file-tile-card-actions is-under">
              <FileActions actions={visibleActions} />
            </div>
          )}
          {children}
        </div>
      </div>,
    )
  }

  if (variant === 'list') {
    return withContextMenu(
      <div {...rootProps}>
        <button type="button" className="file-tile-list-main" disabled={disabled} onClick={open}>
          <span className="file-tile-list-icon">
            <FileTypeIcon fileName={file.fileName} size={26} />
          </span>
          <span className="file-tile-list-text">
            <span className="file-tile-name">{file.fileName ?? t('file.untitled')}</span>
            <span className="file-tile-sub">
              {formatSize(file.fileSize)}
              {meta ? <span className="file-tile-sub-meta"> · {meta}</span> : null}
            </span>
          </span>
        </button>
        {(visibleActions.length > 0 || starNode) && (
          <div className="file-tile-list-tools">
            {visibleActions.length > 0 && <FileActions actions={visibleActions} />}
            {starNode}
          </div>
        )}
        {children}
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
          <button type="button" className="file-tile-fallback" disabled={disabled} onClick={() => onShowDetails?.()}>
            <FileTypeIcon fileName={file.fileName} size={34} />
          </button>
        )
      ) : (
        <button type="button" className="file-tile-main" disabled={disabled} onClick={open}>
          <FileTypeIcon fileName={file.fileName} size={34} />
          <span className="file-tile-name">{file.fileName ?? t('file.untitled')}</span>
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
                  aria-label={t('file.downloadNamed', { name: file.fileName ?? t('file.untitled') })}
                  disabled={disabled}
                  onClick={(event) => {
                    event.stopPropagation()
                    onDownload(file.filePath as string)
                  }}
                >
                  <Download size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('file.download')}</TooltipContent>
            </Tooltip>
          )}
          {onShare && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="file-tile-tool-btn"
                  aria-label={t('file.shareNamed', { name: file.fileName ?? t('file.untitled') })}
                  disabled={disabled}
                  onClick={(event) => {
                    event.stopPropagation()
                    onShare()
                  }}
                >
                  <Share2 size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('file.share')}</TooltipContent>
            </Tooltip>
          )}
          {onShowQr && file.filePath && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="file-tile-tool-btn"
                  aria-label={t('file.qrCodeNamed', { name: file.fileName ?? t('file.untitled') })}
                  disabled={disabled}
                  onClick={(event) => {
                    event.stopPropagation()
                    onShowQr()
                  }}
                >
                  <QrCode size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('file.qrCode')}</TooltipContent>
            </Tooltip>
          )}
        </span>
      )}
      {children}
    </div>,
  )
}
