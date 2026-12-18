import { Download, ExternalLink, QrCode, RotateCcw, Star, Trash2, Undo2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import FileGridDialog from '../../../components/file/FileGridDialog'
import FileTypeIcon from '../../../components/file/FileTypeIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { fileKind, formatSize } from '../../../lib/format'
import { useT } from '../../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../../types'
import type { FileGroupActionLock } from './types'
import LazyPreview from './LazyPreview'

interface FileDetailsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  batch: BatchUploadMessage
  files: ChatMessage[]
  missingFiles: Set<string>
  done: number
  missingCount: number
  batchFavorited: boolean
  lock: FileGroupActionLock
  lockKey: (action: string) => string
  setQrPath: (path: string) => void
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  onRetryFile: (file: ChatMessage) => void | Promise<void>
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
}

export default function FileDetailsDialog({
  open,
  onOpenChange,
  batch,
  files,
  missingFiles,
  done,
  missingCount,
  batchFavorited,
  lock,
  lockKey,
  setQrPath,
  onOpen,
  onOpenImage,
  onDownload,
  onNativeDrag,
  onToggleFavorite,
  onRetryFile,
  onDelete,
}: FileDetailsDialogProps) {
  const t = useT()
  const { busy, pending, run } = lock
  const modalOpen = open
  const setModalOpen = onOpenChange
  return (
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
}
