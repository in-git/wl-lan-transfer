import { useState } from 'react'
import { Download, ExternalLink, QrCode, Send, Share2, Star, Trash2, Undo2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { FilePreviewTile } from '../../components/FilePreview'
import FileTile from '../../components/FileTile'
import FileTypeIcon from '../../components/FileTypeIcon'
import QrCodeModal from '../../components/QrCodeModal'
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
import type { ChatMessage } from '../../types'

interface FileGroupItemProps {
  files: ChatMessage[]
  selfName: string
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onShareFile: (file: ChatMessage) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onToggleStar: (id: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onSend: () => void
}

export default function FileGroupItem({
  files,
  selfName,
  onOpen,
  onOpenImage,
  onDownload,
  onShareFile,
  onDelete,
  onToggleStar,
  onNativeDrag,
  onSend,
}: FileGroupItemProps) {
  const [modalOpen, setModalOpen] = useState(false)
  const [qrPath, setQrPath] = useState<string | null>(null)
  const first = files[0]
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  // 3x3 宫格最多展示 9 个，超出的数量叠加在第 9 个上
  const tiles = files.slice(0, 9)
  const extra = files.length - tiles.length
  const total = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = files.filter((file) => file.status === 'done').length
  const missingFiles = useMissingFiles(files.map((file) => file.filePath ?? ''))
  const missingCount = files.filter(
    (file) => file.filePath && missingFiles.has(file.filePath),
  ).length
  const menu = (
    <ContextMenuContent>
      <ContextMenuItem
        disabled={!first.filePath || (Boolean(first.filePath) && missingFiles.has(first.filePath!))}
        onSelect={() => {
          if (first.filePath && !missingFiles.has(first.filePath)) setQrPath(first.filePath)
        }}
      >
        <QrCode size={14} />
        二维码
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={onSend}>
        <Send size={14} />
        发送
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => setModalOpen(true)}>
        <ExternalLink size={14} />
        查看文件
      </ContextMenuItem>
    </ContextMenuContent>
  )

  return (
    <>
    <ContextMenu>
      <ContextMenuTrigger asChild>
    <div
      className={`msg-row ${isOut ? 'out' : 'in'}`}
      data-message-ids={files.map((file) => file.id).join(' ')}
    >
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {formatTime(first.senderTs || first.ts)}
        </div>
        <div className="file-grid" role="group" aria-label={`${files.length} 个文件`}>
          {tiles.map((file, index) => {
            const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
            const size = file.fileSize ?? 0
            const percent = size > 0 ? Math.min(100, Math.round(((file.transferred ?? (file.status === 'done' ? size : 0)) / size) * 100)) : 0
            const badge = missing
              ? '已失效'
              : file.status === 'failed'
                ? '失败'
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
                      下载
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={!canUse}
                      onSelect={() => {
                        if (canUse) onShareFile(file)
                      }}
                    >
                      <Share2 size={14} />
                      分享
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => onToggleStar(file.id)}>
                      <Star size={14} fill={file.starred ? 'currentColor' : 'none'} />
                      {file.starred ? '取消标记' : '标记'}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={!canUse}
                      onSelect={() => {
                        if (file.filePath && !missing) setQrPath(file.filePath)
                      }}
                    >
                      <QrCode size={14} />
                      二维码
                    </ContextMenuItem>
                  </ContextMenuContent>
                }
              >
                {badge && <span className="file-grid-badge">{badge}</span>}
                {index === tiles.length - 1 && extra > 0 && (
                  <button
                    type="button"
                    className="file-grid-more"
                    aria-label={`查看全部 ${files.length} 个文件`}
                    onClick={() => setModalOpen(true)}
                  >
                    +{extra}
                  </button>
                )}
              </FileTile>
            )
          })}
        </div>
      </div>
    </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>

    <Dialog open={modalOpen} onOpenChange={setModalOpen}>
      <DialogContent className="file-group-modal">
        <DialogHeader>
          <DialogTitle>{files.length} 个文件 · {formatSize(total)}</DialogTitle>
          <DialogDescription>
            {done}/{files.length} 已完成{missingCount > 0 ? ` · ${missingCount} 个文件已失效` : ''}
          </DialogDescription>
        </DialogHeader>
        <div
          className="file-group-list grid"
          id={`file-group-list-${first.id}`}
        >
                {files.map((file) => {
                  const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
                  const status = missing
                    ? '文件已失效'
                    : file.status === 'done'
                      ? '已完成'
                      : file.status === 'failed'
                        ? '失败'
                        : file.direction === 'out'
                          ? '发送中'
                          : '接收中'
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
                        {status !== '已完成' && (
                          <span className="file-group-badges">
                            <span className={`file-group-badge status ${statusClass}`}>{status}</span>
                          </span>
                        )}
                      </div>
                      <span className="file-group-detail">
                        <span className="file-group-name" title={file.fileName ?? ''}>
                          {file.fileName ?? '未命名文件'}
                        </span>
                        <span className="file-group-size">{formatSize(file.fileSize)}</span>
                        <span className="file-group-path" title={file.filePath ?? ''}>
                          {file.filePath ?? '暂无本地路径'}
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
                                  aria-label={`打开 ${file.fileName}`}
                                  onClick={() => onOpen(file.filePath as string)}
                                >
                                  <ExternalLink size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>打开</TooltipContent>
                            </Tooltip>
                            {file.direction !== 'out' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={`下载 ${file.fileName}`}
                                    onClick={() => onDownload(file.filePath as string)}
                                  >
                                    <Download size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>下载</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`二维码 ${file.fileName}`}
                                  onClick={() => setQrPath(file.filePath as string)}
                                >
                                  <QrCode size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>二维码</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`${file.starred ? '取消标记' : '标记'} ${file.fileName}`}
                                  className={file.starred ? 'starred' : undefined}
                                  onClick={() => onToggleStar(file.id)}
                                >
                                  <Star size={14} fill={file.starred ? 'currentColor' : 'none'} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{file.starred ? '取消标记' : '标记'}</TooltipContent>
                            </Tooltip>
                          </>
                        )}
                        {!file.starred && (
                          <>
                            {file.direction === 'out' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={`撤回 ${file.fileName}`}
                                    onClick={() => onDelete(file.id, file.peerId, true)}
                                  >
                                    <Undo2 size={14} />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>撤回</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`删除 ${file.fileName}`}
                                  onClick={() => onDelete(file.id, file.peerId, false)}
                                >
                                  <Trash2 size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>删除</TooltipContent>
                            </Tooltip>
                          </>
                        )}
                      </span>
                    </div>
                  )
                })}
        </div>
      </DialogContent>
    </Dialog>

    <QrCodeModal
      open={Boolean(qrPath)}
      path={qrPath}
      title={files.find((file) => file.filePath === qrPath)?.fileName ?? '文件'}
      onClose={() => setQrPath(null)}
    />
    </>
  )
}
