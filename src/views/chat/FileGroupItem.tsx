import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Download, ExternalLink, FolderOpen, Loader2, Pause, Play, QrCode, RotateCcw, Send, Share2, Star, Trash2, Undo2, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { FilePreviewTile } from '../../components/file/FilePreview'
import FileTile from '../../components/file/FileTile'
import FileGridMore from './FileGridMore'
import FileGridDialog from '../../components/file/FileGridDialog'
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
import { fileExt, fileKind, formatSize, formatTime } from '../../lib/format'
import { useT } from '../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../types'

/** 预览按需挂载：卡片接近视口才创建图片/视频元素，避免大量文件同时解码 */
function LazyPreview({
  path,
  fileName,
  onPreview,
}: {
  path: string
  fileName?: string | null
  onPreview: () => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setActive(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setActive(true)
        observer.disconnect()
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [path])

  return (
    <span ref={ref} className="file-group-lazy-preview">
      {active ? (
        <FilePreviewTile
          path={path}
          fileName={fileName}
          className="file-group-preview file-preview-card"
          onPreview={onPreview}
          compact
        />
      ) : (
        <span className="file-group-preview-fallback">
          <span className="file-type-icon"><FileTypeIcon fileName={fileName} size={36} /></span>
        </span>
      )}
    </span>
  )
}

interface FileGroupItemProps {
  batch: BatchUploadMessage
  selfName: string
  /** 列表层统一批量检测出的失效文件路径，避免每个分组各发一次 IPC */
  missingFiles: Set<string>
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onShareFile: (file: ChatMessage) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDeleteMany: (ids: string[], peerId: string, recall: boolean) => void
  onDeleteBatch: (batchId: string, peerId: string, recall: boolean) => void
  onToggleFavorite: (id: string) => void
  /** 该批次是否已整批收藏 */
  batchFavorited: boolean
  /** 整批收藏：一次只写一条批次记录 */
  onToggleBatchFavorite: (batchId: string, favorited: boolean) => void
  /** 无真实批次号的聚合组：一次批量处理组内文件 */
  onToggleFilesFavorite: (ids: string[], favorited: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onOpenFolder: (path: string) => void
  onSend: () => void
  onRetryFile: (file: ChatMessage) => void
  onScanStatuses?: () => void
  /** 整批暂停 / 继续接收（对方正在传输的批量文件） */
  onSetReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) => void
  /** 取消整批接收：卡片消失并让对方停止剩余文件 */
  onCancelReceiveBatch: (batchId: string, peerId: string) => void
}

/** 宫格默认宽度，作为拖拽最小宽度 */
const GRID_MIN_WIDTH = 384
/** 宫格拖拽最大宽度占消息行宽度的比例 */
const GRID_MAX_RATIO = 0.5

export default function FileGroupItem({
  batch,
  selfName,
  missingFiles,
  onOpen,
  onOpenImage,
  onDownload,
  onShareFile,
  onDelete,
  onDeleteMany,
  onDeleteBatch,
  onToggleFavorite,
  batchFavorited,
  onToggleBatchFavorite,
  onToggleFilesFavorite,
  onNativeDrag,
  onOpenFolder,
  onSend,
  onRetryFile,
  onScanStatuses,
  onSetReceiveBatchPaused,
  onCancelReceiveBatch,
}: FileGroupItemProps) {
  const t = useT()
  const files = batch.previewFiles
  const [modalOpen, setModalOpen] = useState(false)
  const [qrPath, setQrPath] = useState<string | null>(null)
  const [gridWidth, setGridWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  /** 正在等待删除/撤回结果的按钮，用于显示转圈并阻止重复触发 */
  const [pendingAction, setPendingAction] = useState<'recall' | 'delete' | null>(null)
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
  const first = files[0] ?? batch
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  // 超过 9 个时前 8 格展示预览文件，第 9 格换成未展示文件汇总块
  const hasOverflow = batch.total > 9
  const tiles = files.slice(0, hasOverflow ? 8 : 9)
  const overflowFiles = hasOverflow ? files.slice(8, 11) : []
  const extra = Math.max(0, batch.total - 11)
  const sizeTotal = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = batch.done ?? files.filter((file) => file.status === 'done').length
  const missingCount = files.filter(
    (file) => file.filePath && missingFiles.has(file.filePath),
  ).length
  const allFavorited =
    batch.cluster || !batch.batchId ? files.every((file) => file.favorited) : batchFavorited
  const hasOutgoing = files.some((file) => file.direction === 'out')
  // 批量文件所在目录：批量接收时即批次文件夹；发送时取第一个文件的来源目录
  const folderPath = (() => {
    const file = files.find((item) => item.filePath && !missingFiles.has(item.filePath))
    if (!file?.filePath) return null
    return file.filePath.replace(/[\\/][^\\/]*$/, '')
  })()
  const toggleAllFavorites = () => {
    if (batch.cluster || !batch.batchId) {
      const next = !allFavorited
      onToggleFilesFavorite(
        files.filter((file) => (next ? !file.favorited : file.favorited)).map((file) => file.id),
        next,
      )
      return
    }
    onToggleBatchFavorite(batch.batchId, !allFavorited)
  }
  /** 执行删除类操作：等待后端返回期间在按钮上转圈，结束后恢复 */
  const runDeleteAction = (kind: 'recall' | 'delete', action: () => void | Promise<void>) => {
    if (pendingAction) return
    setPendingAction(kind)
    Promise.resolve()
      .then(action)
      .catch(() => {})
      .finally(() => setPendingAction(null))
  }
  const recallAll = () => {
    if (!hasOutgoing) return
    // 连续单文件聚合没有真实批次号，按消息 id 批量撤回
    runDeleteAction('recall', () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, true)
        : onDeleteBatch(batch.batchId, first.peerId, true),
    )
  }
  const deleteAll = () => {
    runDeleteAction('delete', () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, false)
        : onDeleteBatch(batch.batchId, first.peerId, false),
    )
  }
  const failed = batch.failed ?? files.filter((file) => file.status === 'failed').length
  const doneFiles = batch.done ?? files.filter((file) => file.status === 'done').length
  const inFlight = files.some(
    (file) =>
      file.status === 'receiving' ||
      file.status === 'sending' ||
      file.status === 'pending' ||
      file.status === 'paused',
  )
  // 对方还在传：先只显示占位卡片，等收齐后再显示完整文件宫格
  const receivingMode =
    first.direction === 'in' && !batch.cluster && (inFlight || doneFiles + failed < batch.total)
  const batchPaused =
    files.some((file) => file.status === 'paused') &&
    !files.some((file) => file.status === 'receiving')
  if (receivingMode) {
    const percent =
      batch.total > 0 ? Math.min(100, Math.round((doneFiles / batch.total) * 100)) : 0
    return (
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <div className="batch-receiving-card">
            <div className="batch-receiving-head">
              <span className="batch-receiving-anim" aria-hidden="true">
                {batchPaused ? <Pause size={18} /> : <Loader2 size={18} className="spin" />}
              </span>
              <div className="batch-receiving-text">
                <div className="batch-receiving-title">{t('chat.batchReceivingTitle')}</div>
                <div className="batch-receiving-sub">
                  {batch.batchName?.trim() || t('chat.batchReceivingHint')}
                </div>
              </div>
            </div>
            <div className="batch-receiving-track">
              <span style={{ width: `${percent}%` }} />
            </div>
            <div className="batch-receiving-meta">
              <span>{t('chat.batchReceivingProgress', { done: doneFiles, total: batch.total })}</span>
              <span>{percent}%</span>
            </div>
            <div className="batch-receiving-actions">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onSetReceiveBatchPaused(batch.batchId, first.peerId, !batchPaused)}
              >
                {batchPaused ? <Play size={14} /> : <Pause size={14} />}
                {batchPaused ? t('chat.batchResume') : t('chat.batchPause')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="batch-receiving-cancel"
                onClick={() => onCancelReceiveBatch(batch.batchId, first.peerId)}
              >
                <X size={14} />
                {t('chat.batchCancelReceive')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    )
  }
  // 打开文件列表前先扫描状态，避免显示卡住的旧传输进度
  const openModal = () => {
    onScanStatuses?.()
    setModalOpen(true)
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
      <ContextMenuItem onSelect={openModal}>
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
          aria-label={t('chat.fileCount', { count: batch.total })}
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
                onShowDetails={openModal}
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
                {badge && (
                  <span className={`file-grid-badge${file.status === 'failed' ? ' is-failed' : ''}`}>
                    {badge}
                  </span>
                )}
              </FileTile>
            )
          })}
          {hasOverflow && (
            <FileGridMore
              files={overflowFiles}
              extraCount={extra}
              missingFiles={missingFiles}
              onOpen={openModal}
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
            ...(folderPath
              ? [
                  {
                    icon: FolderOpen,
                    label: t('chat.openFolder'),
                    tooltip: t('chat.openFolder'),
                    onClick: () => onOpenFolder(folderPath),
                  },
                ]
              : []),
            ...(hasOutgoing
              ? [
                  {
                    icon: Undo2,
                    label: t('chat.recall'),
                    tooltip: t('chat.recall'),
                    onClick: recallAll,
                    loading: pendingAction === 'recall',
                  },
                ]
              : []),
            {
              icon: Trash2,
              label: t('common.delete'),
              tooltip: t('common.delete'),
              onClick: deleteAll,
              loading: pendingAction === 'delete',
            },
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

    <FileGridDialog
      open={modalOpen}
      onOpenChange={setModalOpen}
      batchId={batch.cluster ? '' : batch.batchId}
      initialFiles={files}
      total={batch.total}
      initialMissing={missingFiles}
      title={batch.batchName || t('chat.fileCount', { count: batch.total })}
      description={
        <>
          {t('chat.doneOfTotal', { done, total: batch.total })}
          {missingCount > 0 ? ` · ${t('chat.filesExpiredCount', { count: missingCount })}` : ''}
        </>
      }
    >
      {(visibleFiles, dialogMissing) =>
        visibleFiles.map((file) => {
                  const missing = Boolean(
                    file.filePath &&
                      (missingFiles.has(file.filePath) || dialogMissing.has(file.filePath)),
                  )
                  const isDone = !missing && file.status === 'done'
                  const status = missing
                    ? t('chat.fileExpired')
                    : file.status === 'done'
                      ? t('chat.completed')
                      : file.status === 'failed'
                        ? t('chat.failed')
                        : file.status === 'paused'
                          ? t('chat.transferPaused')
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
                          <LazyPreview
                            path={file.filePath as string}
                            fileName={file.fileName}
                            onPreview={openFile}
                          />
                        ) : (
                          <span className="file-group-preview-fallback">
                            <span className="file-type-icon"><FileTypeIcon fileName={file.fileName} size={36} /></span>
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
                        {file.status === 'failed' && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="file-group-retry"
                                aria-label={t('chat.retryTransfer')}
                                onClick={() => onRetryFile(file)}
                              >
                                <RotateCcw size={14} />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('chat.retryTransfer')}</TooltipContent>
                          </Tooltip>
                        )}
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
                            {!batchFavorited && (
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
                            )}
                          </>
                        )}
                        {!file.favorited && !batchFavorited && (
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
    </FileGridDialog>

    <QrCodeModal
      open={Boolean(qrPath)}
      path={qrPath}
      title={files.find((file) => file.filePath === qrPath)?.fileName ?? t('chat.file')}
      onClose={() => setQrPath(null)}
    />
    </>
  )
}
