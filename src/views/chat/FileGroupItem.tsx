import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AlertCircle, Check, Download, ExternalLink, FolderOpen, Loader2, Pause, Play, QrCode, RotateCcw, Save, Send, Share2, Star, Trash2, Undo2, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { FilePreviewTile } from '../../components/file/FilePreview'
import FileTile from '../../components/file/FileTile'
import FileGridMore from './FileGridMore'
import CanceledTransferCard from './CanceledTransferCard'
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
import { useTransferActionLock } from '../../hooks/useTransferActionLock'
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

/** 批量接收卡片的状态 */
type BatchRecvState = 'waiting' | 'receiving' | 'paused' | 'partial' | 'failed' | 'done'

interface FileGroupItemProps {
  batch: BatchUploadMessage
  selfName: string
  /** 列表层统一批量检测出的失效文件路径，避免每个分组各发一次 IPC */
  missingFiles: Set<string>
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onShareFile: (file: ChatMessage) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
  onDeleteMany: (ids: string[], peerId: string, recall: boolean) => void | Promise<void>
  onDeleteBatch: (batchId: string, peerId: string, recall: boolean) => void | Promise<void>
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
  onRetryFile: (file: ChatMessage) => void | Promise<void>
  onScanStatuses?: () => void
  /** 整批暂停 / 继续接收（对方正在传输的批量文件） */
  onSetReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) => void | Promise<void>
  /** 取消整批接收：卡片消失并让对方停止剩余文件 */
  onCancelReceiveBatch: (batchId: string, peerId: string) => void | Promise<void>
  /** 整批暂停 / 继续发送（本机正在发送的批量文件） */
  onSetSendBatchPaused: (batchId: string, paused: boolean) => void | Promise<void>
  /** 取消整批发送：未完成的文件标记为已取消 */
  onCancelSendBatch: (batchId: string, peerId: string) => void | Promise<void>
  /** 发送方点击批次卡片：重新打开批量发送进度弹窗 */
  onOpenBatchProgress: (peerId: string, batchId: string, total: number) => void
  /** 重试整批失败的文件：发送方续传，接收方请求对方重发 */
  onRetryBatch: (batchId: string, peerId: string, direction: 'in' | 'out') => void | Promise<void>
}

/** 宫格默认宽度，作为拖拽最小宽度 */
const GRID_MIN_WIDTH = 384
/** 宫格拖拽最大宽度占消息行宽度的比例 */
const GRID_MAX_RATIO = 0.7

export default function FileGroupItem({
  batch,
  selfName,
  missingFiles,
  onOpen,
  onOpenImage,
  onDownload,
  onSaveAs,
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
  onSetSendBatchPaused,
  onCancelSendBatch,
  onOpenBatchProgress,
  onRetryBatch,
}: FileGroupItemProps) {
  const t = useT()
  const { busy, pending, run } = useTransferActionLock()
  const files = batch.previewFiles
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
  const first = files[0] ?? batch
  /** 本卡片的操作锁 key：同一批内所有按钮共用锁，避免并发触发 */
  const lockKey = (action: string) => `file-group:${batch.batchId ?? first.id}:${action}`
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  // 超过 9 个时前 8 格展示预览文件，第 9 格换成未展示文件汇总块
  const hasOverflow = batch.total > 9
  const tiles = files.slice(0, hasOverflow ? 8 : 9)
  const overflowFiles = hasOverflow ? files.slice(8, 11) : []
  const extra = Math.max(0, batch.total - 11)
  // 批次总大小：优先用按整批统计的字节数，缺失时回退到预览文件的累计值
  const sizeTotal =
    batch.totalBytes || files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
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
  const recallAll = () => {
    if (!hasOutgoing) return
    // 连续单文件聚合没有真实批次号，按消息 id 批量撤回
    void run(lockKey('recall'), () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, true)
        : onDeleteBatch(batch.batchId, first.peerId, true),
    )
  }
  const deleteAll = () => {
    void run(lockKey('delete'), () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, false)
        : onDeleteBatch(batch.batchId, first.peerId, false),
    )
  }
  const failed = batch.failed ?? files.filter((file) => file.status === 'failed').length
  const doneFiles = batch.done ?? files.filter((file) => file.status === 'done').length
  const canceledFiles =
    batch.canceled ?? files.filter((file) => file.status === 'canceled').length
  const missingFilesByStatus =
    batch.missing ?? files.filter((file) => file.status === 'missing').length
  const abandonedFiles =
    batch.abandoned ?? files.filter((file) => file.status === 'abandoned').length
  // 整批已取消 / 剩余未完成文件全部取消：只显示已取消卡片。
  // missing / abandoned 也是终态，必须计入，否则个别文件丢失会让整批卡在传输中、取消按钮一直不消失。
  const canceledMode =
    isOut &&
    batch.total > 0 &&
    failed === 0 &&
    canceledFiles > 0 &&
    doneFiles + canceledFiles + missingFilesByStatus + abandonedFiles >= batch.total
  const receivingNow = files.some((file) => file.status === 'receiving')
  // 只有整批文件全部传完才切换九宫格；传输中、排队、暂停、失败、取消、重传中一律保留状态卡片
  const allDone = batch.total > 0 && doneFiles >= batch.total
  // 自动重传失败文件期间同样保持批次卡片
  const retrying = Boolean(batch.retrying)
  const batchInProgress = !batch.cluster && (retrying || !allDone)
  const pausedFiles =
    batch.paused ??
    files.filter((file) => file.status === 'paused' && file.pauseReason !== 'network').length
  const networkPausedFiles =
    batch.networkPaused ??
    files.filter((file) => file.status === 'paused' && file.pauseReason === 'network').length
  /** 接收卡片状态：进行中优先于失败统计，避免传输途中误报 */
  const batchPaused = pausedFiles > 0 && !receivingNow
  const batchRecvState: BatchRecvState = receivingNow
    ? 'receiving'
    : batchPaused
      ? 'paused'
      : networkPausedFiles > 0
        ? 'waiting'
        : retrying
          ? 'receiving'
          : failed > 0
            ? doneFiles > 0
              ? 'partial'
              : 'failed'
            : files.some((file) => file.status === 'pending' || file.status === 'confirm')
              ? 'waiting'
              : batch.total > 0 && doneFiles >= batch.total
                ? 'done'
                : // 预览只截取前 40 个文件：预览全部完成但整批尚未收齐时，
                  // 剩余文件的状态不在预览里，不能据此误报“传输失败”
                  'receiving'
  // 打开文件列表前先扫描状态，避免显示卡住的旧传输进度
  const openModal = () => {
    onScanStatuses?.()
    setModalOpen(true)
  }
  const detailsDialog = (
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
                                disabled={busy}
                                loading={pending === lockKey(`retry:${file.id}`)}
                                onClick={() =>
                                  void run(lockKey(`retry:${file.id}`), () => onRetryFile(file))
                                }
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
                                  disabled={busy}
                                  loading={pending === lockKey(`open:${file.id}`)}
                                  onClick={() =>
                                    void run(lockKey(`open:${file.id}`), () =>
                                      onOpen(file.filePath as string),
                                    )
                                  }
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
                                    disabled={busy}
                                    loading={pending === lockKey(`download:${file.id}`)}
                                    onClick={() =>
                                      void run(lockKey(`download:${file.id}`), () =>
                                        onDownload(file.filePath as string),
                                      )
                                    }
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
                                  disabled={busy}
                                  loading={pending === lockKey(`qr:${file.id}`)}
                                  onClick={() =>
                                    void run(lockKey(`qr:${file.id}`), () =>
                                      setQrPath(file.filePath as string),
                                    )
                                  }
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
                                    disabled={busy}
                                    loading={pending === lockKey(`favorite:${file.id}`)}
                                    onClick={() =>
                                      void run(lockKey(`favorite:${file.id}`), () =>
                                        onToggleFavorite(file.id),
                                      )
                                    }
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
                                    disabled={busy}
                                    loading={pending === lockKey(`recall:${file.id}`)}
                                    onClick={() =>
                                      void run(lockKey(`recall:${file.id}`), () =>
                                        onDelete(file.id, file.peerId, true),
                                      )
                                    }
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
                                  disabled={busy}
                                  loading={pending === lockKey(`delete:${file.id}`)}
                                  onClick={() =>
                                    void run(lockKey(`delete:${file.id}`), () =>
                                      onDelete(file.id, file.peerId, false),
                                    )
                                  }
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
  )
  if (canceledMode) {
    return (
      <div className="msg-row out">
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <CanceledTransferCard
            subtitle={batch.batchName?.trim() || undefined}
            busy={busy || pending === lockKey('delete')}
            onDelete={deleteAll}
          />
        </div>
      </div>
    )
  }
  if (batchInProgress) {
    const percent =
      batch.total > 0 ? Math.min(100, Math.round((doneFiles / batch.total) * 100)) : 0
    // 全失败用红色，部分失败用橙黄色区分
    const batchStatePartial = batchRecvState === 'partial'
    const batchStateError = batchRecvState === 'failed'
    const batchStateText: Record<BatchRecvState, string> = {
      waiting: t('chat.batchStateWaiting'),
      receiving: t('chat.batchReceivingTitle'),
      paused: t('chat.batchStatePaused'),
      partial: t('chat.batchStateFailedCount', { count: failed }),
      failed: t('chat.batchStateFailed'),
      done: t('chat.batchStateDone'),
    }
    const pauseLabel = isOut ? t('chat.pauseSend') : t('chat.batchPause')
    const resumeLabel = isOut ? t('chat.resumeSend') : t('chat.batchResume')
    const cancelLabel = isOut ? t('chat.cancelSend') : t('chat.batchCancelReceive')
    return (
      <>
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <div
            className={`batch-receiving-card${isOut ? ' is-clickable' : ''}`}
            role={isOut ? 'button' : undefined}
            tabIndex={isOut ? 0 : undefined}
            title={isOut ? t('chat.batchViewProgress') : undefined}
            aria-disabled={isOut && busy ? true : undefined}
            onClick={
              isOut
                ? () => {
                    if (busy) return
                    onOpenBatchProgress(first.peerId, batch.batchId, batch.total)
                  }
                : undefined
            }
            onKeyDown={
              isOut
                ? (event) => {
                    if (busy) return
                    if (event.target !== event.currentTarget) return
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    onOpenBatchProgress(first.peerId, batch.batchId, batch.total)
                  }
                : undefined
            }
          >
            <div className="batch-receiving-head">
              <span
                className={`batch-receiving-anim${batchStateError ? ' is-error' : batchStatePartial ? ' is-partial' : ''}`}
                aria-hidden="true"
              >
                {batchRecvState === 'receiving' || batchRecvState === 'waiting' ? (
                  <Loader2 size={18} className="spin" />
                ) : batchRecvState === 'paused' ? (
                  <Pause size={18} />
                ) : batchRecvState === 'done' ? (
                  <Check size={18} />
                ) : (
                  <AlertCircle size={18} />
                )}
              </span>
              <div className="batch-receiving-text">
                <div className={`batch-receiving-title${batchStatePartial ? ' is-partial' : ''}`}>{batchStateText[batchRecvState]}</div>
                {batch.batchName?.trim() ? (
                  <div className="batch-receiving-sub">{batch.batchName}</div>
                ) : null}
              </div>
            </div>
            <div className={`batch-receiving-track${batchStateError ? ' is-error' : batchStatePartial ? ' is-partial' : ''}`}>
              <span style={{ width: `${percent}%` }} />
            </div>
            <div className="batch-receiving-meta">
              <span>
                {doneFiles} / {batch.total}
              </span>
              {sizeTotal > 0 && <span>{formatSize(sizeTotal)}</span>}
              <span>{percent}%</span>
            </div>
            {batchRecvState !== 'done' && (
              <div
                className="batch-receiving-actions"
                onClick={(event) => event.stopPropagation()}
              >
                {(batchRecvState === 'receiving' ||
                  batchRecvState === 'waiting') && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={pauseLabel}
                        disabled={busy}
                        loading={pending === lockKey('pause')}
                        onClick={() =>
                          void run(lockKey('pause'), () =>
                            isOut
                              ? onSetSendBatchPaused(batch.batchId, true)
                              : onSetReceiveBatchPaused(batch.batchId, first.peerId, true),
                          )
                        }
                      >
                        <Pause size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{pauseLabel}</TooltipContent>
                  </Tooltip>
                )}
                {batchRecvState === 'paused' && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={resumeLabel}
                        disabled={busy}
                        loading={pending === lockKey('pause')}
                        onClick={() =>
                          void run(lockKey('pause'), () =>
                            isOut
                              ? onSetSendBatchPaused(batch.batchId, false)
                              : onSetReceiveBatchPaused(batch.batchId, first.peerId, false),
                          )
                        }
                      >
                        <Play size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{resumeLabel}</TooltipContent>
                  </Tooltip>
                )}
                {(batchRecvState === 'partial' || batchRecvState === 'failed') && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('chat.batchRetryFailed')}
                        disabled={busy}
                        loading={pending === lockKey('retry')}
                        onClick={() =>
                          void run(lockKey('retry'), () =>
                            onRetryBatch(batch.batchId, first.peerId, isOut ? 'out' : 'in'),
                          )
                        }
                      >
                        <RotateCcw size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{t('chat.batchRetryFailed')}</TooltipContent>
                  </Tooltip>
                )}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="destructive"
                      className="batch-receiving-cancel"
                      aria-label={cancelLabel}
                      disabled={busy}
                      loading={pending === lockKey('cancel')}
                      onClick={() =>
                        void run(lockKey('cancel'), () =>
                          isOut
                            ? onCancelSendBatch(batch.batchId, first.peerId)
                            : onCancelReceiveBatch(batch.batchId, first.peerId),
                        )
                      }
                    >
                      <X size={14} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{cancelLabel}</TooltipContent>
                </Tooltip>
              </div>
            )}
          </div>
        </div>
      </div>
      </>
    )
  }
  const menu = (
    <ContextMenuContent>
      <ContextMenuItem
        disabled={busy || !first.filePath || (Boolean(first.filePath) && missingFiles.has(first.filePath!))}
        onSelect={() => {
          if (busy || !first.filePath || missingFiles.has(first.filePath)) return
          void run(lockKey('qr'), () => setQrPath(first.filePath as string))
        }}
      >
        <QrCode size={14} />
        {t('chat.qrCode')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={busy}
        onSelect={() => void run(lockKey('send'), onSend)}
      >
        <Send size={14} />
        {t('common.send')}
      </ContextMenuItem>
      <ContextMenuItem
        disabled={busy}
        onSelect={() => void run(lockKey('view-files'), openModal)}
      >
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
              : file.status === 'canceled'
                ? t('chat.canceledShort')
                : file.status === 'failed'
                  ? t('chat.failedShort')
                  : file.status === 'sending' || file.status === 'receiving' || file.status === 'paused'
                    ? `${percent}%`
                    : ''
            const canUse = Boolean(file.filePath && !missing)
            // 已取消的文件仅保留删除，不提供打开 / 另存为 / 分享等操作
            const fileCanceled = file.status === 'canceled'
            const tileUsable = canUse && !fileCanceled
            return (
              <FileTile
                key={file.id}
                file={file}
                missing={missing}
                variant="grid"
                onOpen={
                  tileUsable
                    ? (path) => void run(lockKey(`open:${file.id}`), () => onOpen(path))
                    : undefined
                }
                onOpenImage={
                  tileUsable
                    ? (path) => void run(lockKey(`open-image:${file.id}`), () => onOpenImage(path))
                    : undefined
                }
                onDownload={
                  tileUsable
                    ? (path) => void run(lockKey(`download:${file.id}`), () => onDownload(path))
                    : undefined
                }
                onShare={
                  tileUsable
                    ? () => void run(lockKey(`share:${file.id}`), () => onShareFile(file))
                    : undefined
                }
                onShowQr={
                  tileUsable
                    ? () => void run(lockKey(`qr:${file.id}`), () => setQrPath(file.filePath as string))
                    : undefined
                }
                onShowDetails={() => void run(lockKey('view-files'), openModal)}
                onNativeDrag={tileUsable ? (path) => onNativeDrag(path, false) : undefined}
                disabled={busy}
                contextMenu={
                  <ContextMenuContent>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`save-as:${file.id}`), () =>
                          onSaveAs(file.filePath as string, file.fileName ?? undefined),
                        )
                      }}
                    >
                      <Save size={14} />
                      {t('chat.saveAs')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`share:${file.id}`), () => onShareFile(file))
                      }}
                    >
                      <Share2 size={14} />
                      {t('chat.share')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || fileCanceled}
                      onSelect={() =>
                        void run(lockKey(`favorite:${file.id}`), () => onToggleFavorite(file.id))
                      }
                    >
                      <Star size={14} fill={file.favorited ? 'currentColor' : 'none'} />
                      {file.favorited ? t('chat.unfavorite') : t('chat.favorite')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`qr:${file.id}`), () => setQrPath(file.filePath as string))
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
              onOpen={() => void run(lockKey('view-files'), openModal)}
              disabled={busy}
            />
          )}
        </div>
        <IconActionBar
          className="file-grid-bar"
          busy={busy}
          actions={[
            {
              icon: Star,
              iconProps: { fill: allFavorited ? 'currentColor' : 'none' },
              label: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              tooltip: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              onClick: () => void run(lockKey('favorite'), toggleAllFavorites),
              loading: pending === lockKey('favorite'),
              className: allFavorited ? 'starred' : undefined,
            },
            ...(folderPath
              ? [
                  {
                    icon: FolderOpen,
                    label: t('chat.openFolder'),
                    tooltip: t('chat.openFolder'),
                    onClick: () => void run(lockKey('open-folder'), () => onOpenFolder(folderPath)),
                    loading: pending === lockKey('open-folder'),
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
                    loading: pending === lockKey('recall'),
                  },
                ]
              : []),
            ...(failed > 0 && !batch.cluster
              ? [
                  {
                    icon: RotateCcw,
                    label: t('chat.batchRetryFailed'),
                    tooltip: t('chat.batchRetryFailed'),
                    onClick: () =>
                      void run(lockKey('retry'), () =>
                        onRetryBatch(batch.batchId, first.peerId, isOut ? 'out' : 'in'),
                      ),
                    loading: pending === lockKey('retry'),
                  },
                ]
              : []),
            {
              icon: Trash2,
              label: t('common.delete'),
              tooltip: t('common.delete'),
              onClick: deleteAll,
              loading: pending === lockKey('delete'),
            },
            {
              icon: Send,
              label: t('common.send'),
              tooltip: t('common.send'),
              onClick: () => void run(lockKey('send'), onSend),
              loading: pending === lockKey('send'),
            },
          ]}
        />
      </div>
    </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>

    {detailsDialog}

    <QrCodeModal
      open={Boolean(qrPath)}
      path={qrPath}
      title={files.find((file) => file.filePath === qrPath)?.fileName ?? t('chat.file')}
      onClose={() => setQrPath(null)}
    />
    </>
  )
}
