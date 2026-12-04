import { useState } from 'react'
import { motion } from 'framer-motion'
import { ChevronDown, Download, ExternalLink, FolderOpen, LayoutGrid, List, QrCode, Trash2, Undo2 } from 'lucide-react'
import Avatar from './Avatar'
import FilePreviewModal, { FilePreviewTile } from './FilePreview'
import FileTypeIcon from './FileTypeIcon'
import QrCodeModal from './QrCodeModal'
import { Button } from './ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { fileExt, formatSize, formatTime } from '../lib/format'
import { useMissingFiles } from '../hooks/useMissingFiles'
import type { ChatMessage } from '../types'

const SWIFTUI_SMOOTH = { type: 'spring' as const, stiffness: 300, damping: 20 }

interface FileGroupItemProps {
  files: ChatMessage[]
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onDownload: (path: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
}

export default function FileGroupItem({
  files,
  selfName,
  onOpen,
  onReveal,
  onDownload,
  onDelete,
}: FileGroupItemProps) {
  const [modalOpen, setModalOpen] = useState(false)
  const [view, setView] = useState<'list' | 'grid'>('list')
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
    <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {formatTime(first.ts)}
        </div>
        <div className={`file-group${isOut ? ' out' : ''}`}>
          <div className="file-group-head">
            <button
              type="button"
              className="file-group-open"
              aria-haspopup="dialog"
              onClick={() => setModalOpen(true)}
            >
              <span className="file-group-icon">
                <FolderOpen size={22} />
              </span>
              <span className="file-group-copy">
                <span className="file-group-title">
                  {files.length} 个文件 · {formatSize(total)}
                </span>
                <span className="file-group-sub">
                  {done}/{files.length} 已完成{missingCount > 0 ? ` · ${missingCount} 个文件已失效` : ''} · 点击查看
                </span>
              </span>
              <motion.span
                className="file-group-chevron"
                animate={{ rotate: 0 }}
                transition={SWIFTUI_SMOOTH}
              >
                <ChevronDown size={16} />
              </motion.span>
            </button>
            <div className="file-group-head-actions">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="file-group-view-btn"
                    aria-label="列表视图"
                    aria-pressed={view === 'list'}
                    onClick={(event) => {
                      event.stopPropagation()
                      setView('list')
                      setModalOpen(true)
                    }}
                  >
                    <List size={15} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>列表视图</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="file-group-view-btn"
                    aria-label="网格视图"
                    aria-pressed={view === 'grid'}
                    onClick={(event) => {
                      event.stopPropagation()
                      setView('grid')
                      setModalOpen(true)
                    }}
                  >
                    <LayoutGrid size={15} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>网格视图</TooltipContent>
              </Tooltip>
              {first.filePath && !missingFiles.has(first.filePath) && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="file-group-folder"
                      aria-label="所在文件夹"
                      onClick={(event) => {
                        event.stopPropagation()
                        onReveal(first.filePath as string)
                      }}
                    >
                      <FolderOpen size={15} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>所在文件夹</TooltipContent>
                </Tooltip>
              )}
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
        <div className="file-group-modal-toolbar">
          <Button variant="ghost" size="icon-sm" aria-label="列表视图" aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <List size={15} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="网格视图" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
            <LayoutGrid size={15} />
          </Button>
        </div>
        <div
          className={`file-group-list ${view === 'grid' ? 'grid' : 'list'}`}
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
                      className={`file-group-row${view === 'grid' ? ' grid' : ''}`}
                      key={file.id}
                      draggable={draggable}
                      onDragStart={(event) => {
                        if (!file.filePath || missing) return
                        event.dataTransfer.setData('text/plain', file.filePath)
                        event.dataTransfer.setData('application/x-lanlink-files', JSON.stringify([file.filePath]))
                        event.dataTransfer.effectAllowed = 'copy'
                      }}
                    >
                      <div className="file-group-preview-wrap">
                        {canPreview ? (
                          <FilePreviewTile
                            path={file.filePath as string}
                            fileName={file.fileName}
                            className="file-group-preview"
                            onPreview={() => setPreviewFile(file)}
                            compact={view === 'list'}
                          />
                        ) : (
                          <span className="file-group-preview-fallback">
                            <span className="file-type-icon"><FileTypeIcon fileName={file.fileName} size={view === 'grid' ? 40 : 20} /></span>
                            {view === 'grid' && <span className="file-group-ext-label">{fileExt(file.fileName)}</span>}
                          </span>
                        )}
                        <span className="file-group-badges">
                          {view === 'grid' && <span className="file-group-badge size">{formatSize(file.fileSize)}</span>}
                          <span className={`file-group-badge status ${statusClass}`}>{status}</span>
                        </span>
                      </div>
                      <span className="file-group-detail">
                        <span className="file-group-name" title={file.fileName ?? ''}>
                          {file.fileName ?? '未命名文件'}
                        </span>
                        {view === 'list' && <span className="file-group-size">{formatSize(file.fileSize)}</span>}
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
                          </>
                        )}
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
