import { useState, type MouseEvent } from 'react'
import { Download, ExternalLink, FolderOpen, QrCode, Send, Star, Trash2, Undo2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import FileActions from '../../components/FileActions'
import FilePreviewModal, { FilePreviewTile } from '../../components/FilePreview'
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
import { fileExt, formatSize, formatTime } from '../../lib/format'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import type { ChatMessage } from '../../types'

interface FileGroupItemProps {
  files: ChatMessage[]
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onDownload: (path: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onToggleStar: (id: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onSend: () => void
}

export default function FileGroupItem({
  files,
  selfName,
  onOpen,
  onReveal,
  onDownload,
  onDelete,
  onToggleStar,
  onNativeDrag,
  onSend,
}: FileGroupItemProps) {
  const [modalOpen, setModalOpen] = useState(false)
  const [qrPath, setQrPath] = useState<string | null>(null)
  const [previewFile, setPreviewFile] = useState<ChatMessage | null>(null)
  const first = files[0]
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  const total = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = files.filter((file) => file.status === 'done').length
  const missingFiles = useMissingFiles(files.map((file) => file.filePath ?? ''))
  const missingCount = files.filter(
    (file) => file.filePath && missingFiles.has(file.filePath),
  ).length
  // 整个文件组是否都已标记为重要
  const allStarred = files.length > 0 && files.every((file) => file.starred)
  const toggleGroupStar = () => {
    const next = !allStarred
    // 只切换状态不一致的文件，已符合目标的保持不变
    files.forEach((file) => {
      if (Boolean(file.starred) !== next) onToggleStar(file.id)
    })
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
        <div className={`file-group${isOut ? ' out' : ''}`}>
          <div className="file-group-head">
            <div
              className="file-group-open"
              role="button"
              tabIndex={0}
              aria-haspopup="dialog"
              onClick={() => setModalOpen(true)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setModalOpen(true)
                }
              }}
            >
              <span className="file-group-icon">
                <FolderOpen size={28} />
              </span>
              <span className="file-group-copy">
                <span className="file-group-title">
                  {files.length} 个文件 · {formatSize(total)}
                </span>
                <span className="file-group-sub">
                  {done}/{files.length} 已完成{missingCount > 0 ? ` · ${missingCount} 个文件已失效` : ''}
                </span>
                <FileActions
                  as="span"
                  actions={[
                    ...(first.filePath && !missingFiles.has(first.filePath)
                      ? [
                          {
                            icon: FolderOpen,
                            label: '所在文件夹',
                            tooltip: '所在文件夹',
                            onClick: (event: MouseEvent<HTMLButtonElement>) => {
                              event.stopPropagation()
                              onReveal(first.filePath as string)
                            },
                          },
                        ]
                      : []),
                    {
                      icon: Star,
                      iconProps: { fill: allStarred ? 'currentColor' : 'none' },
                      label: allStarred ? '取消全部重要文件' : '全部标记为重要',
                      tooltip: allStarred ? '取消全部重要文件' : '全部标记为重要',
                      onClick: (event) => {
                        event.stopPropagation()
                        toggleGroupStar()
                      },
                      className: allStarred ? 'starred' : '',
                    },
                  ]}
                />
              </span>
            </div>
          </div>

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
          className="file-group-list list"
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
                  return (
                    <div
                      className="file-group-row"
                      key={file.id}
                      draggable={draggable}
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
                            className="file-group-preview"
                            onPreview={() => setPreviewFile(file)}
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
                      <span className="file-group-actions">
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
                                  aria-label={`重要文件 ${file.fileName}`}
                                  className={file.starred ? 'starred' : undefined}
                                  onClick={() => onToggleStar(file.id)}
                                >
                                  <Star size={14} fill={file.starred ? 'currentColor' : 'none'} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{file.starred ? '取消重要文件' : '标记为重要文件'}</TooltipContent>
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
    <FilePreviewModal
      open={Boolean(previewFile)}
      path={previewFile?.filePath ?? null}
      fileName={previewFile?.fileName}
      fileSize={previewFile?.fileSize}
      onClose={() => setPreviewFile(null)}
      onOpen={onOpen}
    />
    </>
  )
}
