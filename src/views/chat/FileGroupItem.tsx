import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Download, ExternalLink, QrCode, Send, Share2, Star, Trash2, Undo2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { FilePreviewTile } from '../../components/file/FilePreview'
import FileTile from '../../components/file/FileTile'
import FileGridMore from './FileGridMore'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import QrCodeModal from '../../components/QrCodeModal'
import IconActionBar from '../../components/ui/icon-action-bar'
import { Button } from '../../components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { fileExt, fileKind, formatSize, formatTime } from '../../lib/format'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileGroupItemProps {
  files: ChatMessage[]
  selfName: string
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onShareFile: (file: ChatMessage) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onToggleFavorite: (id: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onSend: () => void
}

/** 宫格默认宽度，作为拖拽最小宽度 */
const GRID_MIN_WIDTH = 384
/** 宫格拖拽最大宽度占消息行宽度的比例 */
const GRID_MAX_RATIO = 0.5
/** 全部文件弹窗每次渲染的数量 */
const MODAL_PAGE_SIZE = 24

export default function FileGroupItem({
  files,
  selfName,
  onOpen,
  onOpenImage,
  onDownload,
  onShareFile,
  onDelete,
  onToggleFavorite,
  onNativeDrag,
  onSend,
}: FileGroupItemProps) {
  const t = useT()
  const [modalOpen, setModalOpen] = useState(false)
  const [qrPath, setQrPath] = useState<string | null>(null)
  const [gridWidth, setGridWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const resizeState = useRef<{
    startX: number
    startWidth: number
    grow: number
    minWidth: number
    maxWidth: number
  } | null>(null)

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.parentElement
    if (!host) return
    event.preventDefault()
    event.stopPropagation()
    const row = host.closest('.msg-row')
    const rowWidth = row ? row.clientWidth : 0
    const startWidth = host.getBoundingClientRect().width
    const minWidth = Math.min(startWidth, GRID_MIN_WIDTH)
    resizeState.current = {
      startX: event.clientX,
      startWidth,
      grow: isOut ? -1 : 1,
      minWidth,
      maxWidth: Math.max(minWidth, Math.round(rowWidth * GRID_MAX_RATIO)),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setResizing(true)
  }

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = resizeState.current
    if (!state) return
    const delta = (event.clientX - state.startX) * state.grow
    const width = Math.round(state.startWidth + delta)
    setGridWidth(Math.min(Math.max(width, state.minWidth), state.maxWidth))
  }

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeState.current) return
    resizeState.current = null
    setResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }
  const [visibleCount, setVisibleCount] = useState(MODAL_PAGE_SIZE)
  const modalScrollRef = useRef<HTMLDivElement>(null)

  // 弹窗打开时重置分页，并在滚动接近底部时自动加载下一批
  useEffect(() => {
    if (!modalOpen) return
    setVisibleCount(MODAL_PAGE_SIZE)
    const el = modalScrollRef.current
    if (!el) return
    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
        setVisibleCount((count) =>
          count >= files.length ? count : Math.min(count + MODAL_PAGE_SIZE, files.length),
        )
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [modalOpen, files.length])

  const visibleFiles = files.slice(0, visibleCount)
  const hasMore = visibleCount < files.length
  const first = files[0]
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  // 超过 9 个时前 8 格展示文件，第 9 格换成未展示文件汇总块
  const hasOverflow = files.length > 9
  const tiles = files.slice(0, hasOverflow ? 8 : 9)
  const overflowFiles = hasOverflow ? files.slice(8, 11) : []
  const extra = files.length - 9
  const total = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = files.filter((file) => file.status === 'done').length
  const missingFiles = useMissingFiles(files.map((file) => file.filePath ?? ''))
  const missingCount = files.filter(
    (file) => file.filePath && missingFiles.has(file.filePath),
  ).length
  const allFavorited = files.every((file) => file.favorited)
  const hasOutgoing = files.some((file) => file.direction === 'out')
  const toggleAllFavorites = () => {
    files
      .filter((file) => (allFavorited ? file.favorited : !file.favorited))
      .forEach((file) => onToggleFavorite(file.id))
  }
  const recallAll = () => {
    files
      .filter((file) => file.direction === 'out')
      .forEach((file) => onDelete(file.id, file.peerId, true))
  }
  const menu = (
    <ContextMenuContent>
      <ContextMenuItem
        disabled={!first.filePath || (Boolean(first.filePath) && missingFiles.has(first.filePath!))}
        onSelect={() => {
          if (first.filePath && !missingFiles.has(first.filePath)) setQrPath(first.filePath)
        }}
      >
        <QrCode size={14} />
        {t('chat.qrCode')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={onSend}>
        <Send size={14} />
        {t('common.send')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => setModalOpen(true)}>
        <ExternalLink size={14} />
        {t('chat.viewFiles')}
      </ContextMenuItem>
    </ContextMenuContent>
  )

  return (
    <>
    <ContextMenu>
      <ContextMenuTrigger asChild>
    <div
      className={`msg-row ${isOut ? 'out' : 'in'}${allFavorited ? ' favorited' : ''}`}
      data-message-ids={files.map((file) => file.id).join(' ')}
    >
      <Avatar name={displayName} size={36} />
      <div className="msg-body is-file-grid">
        <div className="msg-meta">
          {isOut ? (
            <>
              <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
              {allFavorited && (
                <>
                  <span className="msg-favorite" aria-label={t('chat.favorite')}>
                    <Star size={11} fill="currentColor" />
                  </span>
                  {' · '}
                </>
              )}
              {allFavorited ? (
                <>
                  <span className="msg-name-first">{displayName.slice(0, 1)}</span>
                  {displayName.slice(1)}
                </>
              ) : (
                displayName
              )}
            </>
          ) : (
            <>
              {allFavorited ? (
                <>
                  <span className="msg-name-first">{displayName.slice(0, 1)}</span>
                  {displayName.slice(1)}
                </>
              ) : (
                displayName
              )}
              {allFavorited && (
                <>
                  {' · '}
                  <span className="msg-favorite" aria-label={t('chat.favorite')}>
                    <Star size={11} fill="currentColor" />
                  </span>
                </>
              )}
              <span className="msg-time"> · {formatTime(first.senderTs || first.ts)}</span>
            </>
          )}
        </div>
        <div
          className={`file-grid${resizing ? ' is-resizing' : ''}`}
          style={gridWidth ? { width: gridWidth } : undefined}
          role="group"
          aria-label={t('chat.fileCount', { count: files.length })}
        >
          <div
            className={`rich-text-resize-handle ${isOut ? 'is-left' : 'is-right'}`}
            role="separator"
            aria-orientation="vertical"
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
          >
            <span />
          </div>
          {tiles.map((file) => {
            const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
            const size = file.fileSize ?? 0
            const percent = size > 0 ? Math.min(100, Math.round(((file.transferred ?? (file.status === 'done' ? size : 0)) / size) * 100)) : 0
            const badge = missing
              ? t('chat.expiredShort')
              : file.status === 'failed'
                ? t('chat.failedShort')
                : file.status === 'sending' || file.status === 'receiving' || file.status === 'paused'
                  ? `${percent}%`
                  : ''
            const canUse = Boolean(file.filePath && !missing)
            return (
              <FileTile
                key={file.id}
                file={file}
                missing={missing}
                variant="grid"
                onOpen={onOpen}
                onOpenImage={onOpenImage}
                onDownload={file.filePath ? onDownload : undefined}
                onShare={file.filePath ? () => onShareFile(file) : undefined}
                onShowQr={
                  canUse ? () => setQrPath(file.filePath as string) : undefined
                }
                onShowDetails={() => setModalOpen(true)}
                onNativeDrag={(path) => onNativeDrag(path, false)}
                contextMenu={
                  <ContextMenuContent>
                    <ContextMenuItem
                      disabled={!canUse}
                      onSelect={() => {
                        if (file.filePath && !missing) onDownload(file.filePath)
                      }}
                    >
                      <Download size={14} />
                      {t('chat.download')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={!canUse}
                      onSelect={() => {
                        if (canUse) onShareFile(file)
                      }}
                    >
                      <Share2 size={14} />
                      {t('chat.share')}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => onToggleFavorite(file.id)}>
                      <Star size={14} fill={file.favorited ? 'currentColor' : 'none'} />
                      {file.favorited ? t('chat.unfavorite') : t('chat.favorite')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={!canUse}
                      onSelect={() => {
                        if (file.filePath && !missing) setQrPath(file.filePath)
                      }}
                    >
                      <QrCode size={14} />
                      {t('chat.qrCode')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                }
              >
                {badge && <span className="file-grid-badge">{badge}</span>}
              </FileTile>
            )
          })}
          {hasOverflow && (
            <FileGridMore
              files={overflowFiles}
              extraCount={extra}
              missingFiles={missingFiles}
              onOpen={() => setModalOpen(true)}
            />
          )}
        </div>
        <IconActionBar
          className="file-grid-bar"
          actions={[
            {
              icon: Star,
              iconProps: { fill: allFavorited ? 'currentColor' : 'none' },
              label: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              tooltip: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              onClick: toggleAllFavorites,
              className: allFavorited ? 'starred' : undefined,
            },
            ...(hasOutgoing
              ? [
                  {
                    icon: Undo2,
                    label: t('chat.recall'),
                    tooltip: t('chat.recall'),
                    onClick: recallAll,
                  },
                ]
              : []),
            {
              icon: Send,
              label: t('common.send'),
              tooltip: t('common.send'),
              onClick: onSend,
            },
          ]}
        />
      </div>
    </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>

    <Dialog open={modalOpen} onOpenChange={setModalOpen}>
      <DialogContent className="file-group-modal" ref={modalScrollRef}>
        <DialogHeader>
          <DialogTitle>{t('chat.filesWithSize', { count: files.length, size: formatSize(total) })}</DialogTitle>
          <DialogDescription>
            {t('chat.doneOfTotal', { done, total: files.length })}
            {missingCount > 0 ? ` · ${t('chat.filesExpiredCount', { count: missingCount })}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div
          className="file-group-list grid"
          id={`file-group-list-${first.id}`}
        >
                {visibleFiles.map((file) => {
                  const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
                  const isDone = !missing && file.status === 'done'
                  const status = missing
                    ? t('chat.fileExpired')
                    : file.status === 'done'
                      ? t('chat.completed')
                      : file.status === 'failed'
                        ? t('chat.failed')
                        : file.direction === 'out'
                          ? t('chat.sendingLabel')
                          : t('chat.receivingLabel')
                  const canPreview = Boolean(file.filePath && !missing)
                  const draggable = Boolean(file.filePath && !missing)
                  const statusClass = missing
                    ? 'missing'
                    : file.status === 'done'
                      ? 'done'
                      : file.status === 'failed'
                        ? 'failed'
                        : file.status
                  const openFile = () => {
                    if (!canPreview) return
                    if (fileKind(file.fileName) === 'image') onOpenImage(file.filePath as string)
                    else onOpen(file.filePath as string)
                  }
                  return (
                    <div
                      className="file-group-row grid"
                      key={file.id}
                      draggable={draggable}
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest('button, [role="button"]')) return
                        openFile()
                      }}
                      onDragStart={(event) => {
                        if (!file.filePath || missing) return
                        event.preventDefault()
                        onNativeDrag(file.filePath, false)
                      }}
                    >
                      <div className="file-group-preview-wrap">
                        {canPreview ? (
                          <FilePreviewTile
                            path={file.filePath as string}
                            fileName={file.fileName}
                            className="file-group-preview file-preview-card"
                            onPreview={openFile}
                            compact
                          />
                        ) : (
                          <span className="file-group-preview-fallback">
                            <span className="file-type-icon"><FileTypeIcon fileName={file.fileName} size={20} /></span>
                          </span>
                        )}
                        {!isDone && (
                          <span className="file-group-badges">
                            <span className={`file-group-badge status ${statusClass}`}>{status}</span>
                          </span>
                        )}
                      </div>
                      <span className="file-group-detail">
                        <span className="file-group-name" title={file.fileName ?? ''}>
                          {file.fileName ?? t('chat.unnamedFile')}
                        </span>
                        <span className="file-group-size">{formatSize(file.fileSize)}</span>
                        <span className="file-group-path" title={file.filePath ?? ''}>
                          {file.filePath ?? t('chat.noLocalPath')}
                        </span>
                      </span>
                      <span className="file-group-actions" onClick={(event) => event.stopPropagation()}>
                        {file.filePath && !missing && (
                          <>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t('chat.openNamed', { name: file.fileName ?? t('chat.unnamedFile') })}
                                  onClick={() => onOpen(file.filePath as string)}
                                >
                                  <ExternalLink size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('common.open')}</TooltipContent>
                            </Tooltip>
                            {file.direction !== 'out' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t('chat.downloadNamed', { name: file.fileName ?? t('chat.unnamedFile') })}
                                    onClick={() => onDownload(file.filePath as string)}
                                  >
                                    <Download size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t('chat.download')}</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t('chat.qrCodeNamed', { name: file.fileName ?? t('chat.unnamedFile') })}
                                  onClick={() => setQrPath(file.filePath as string)}
                                >
                                  <QrCode size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('chat.qrCode')}</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`${file.favorited ? t('chat.unfavorite') : t('chat.favorite')} ${file.fileName ?? t('chat.unnamedFile')}`}
                                  className={file.favorited ? 'starred' : undefined}
                                  onClick={() => onToggleFavorite(file.id)}
                                >
                                  <Star size={14} fill={file.favorited ? 'currentColor' : 'none'} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{file.favorited ? t('chat.unfavorite') : t('chat.favorite')}</TooltipContent>
                            </Tooltip>
                          </>
                        )}
                        {!file.favorited && (
                          <>
                            {file.direction === 'out' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t('chat.recallNamed', { name: file.fileName ?? t('chat.unnamedFile') })}
                                    onClick={() => onDelete(file.id, file.peerId, true)}
                                  >
                                    <Undo2 size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t('chat.recall')}</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t('chat.deleteNamed', { name: file.fileName ?? t('chat.unnamedFile') })}
                                  onClick={() => onDelete(file.id, file.peerId, false)}
                                >
                                  <Trash2 size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('common.delete')}</TooltipContent>
                            </Tooltip>
                          </>
                        )}
                      </span>
                    </div>
                  )
                })}
        </div>
        {hasMore && (
          <div className="file-group-load-more">
            <Button
              variant="ghost"
              onClick={() =>
                setVisibleCount((count) => Math.min(count + MODAL_PAGE_SIZE, files.length))
              }
            >
              {t('chat.loadMore', { count: files.length - visibleCount })}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>

    <QrCodeModal
      open={Boolean(qrPath)}
      path={qrPath}
      title={files.find((file) => file.filePath === qrPath)?.fileName ?? t('chat.file')}
      onClose={() => setQrPath(null)}
    />
    </>
  )
}
