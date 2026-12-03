import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Download, ExternalLink, FolderOpen } from 'lucide-react'
import Avatar from './Avatar'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { fileExt, formatSize, formatTime } from '../lib/format'
import type { ChatMessage } from '../types'

const SWIFTUI_SMOOTH = { type: 'spring' as const, stiffness: 300, damping: 20 }

interface FileGroupItemProps {
  files: ChatMessage[]
  selfName: string
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onDownload: (path: string) => void
}

export default function FileGroupItem({
  files,
  selfName,
  onOpen,
  onReveal,
  onDownload,
}: FileGroupItemProps) {
  const [expanded, setExpanded] = useState(false)
  const first = files[0]
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  const total = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = files.filter((file) => file.status === 'done').length

  return (
    <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {formatTime(first.ts)}
        </div>
        <div className={`file-group${isOut ? ' out' : ''}`}>
          <button className="file-group-head" onClick={() => setExpanded((value) => !value)}>
            <span className="file-group-icon">
              <FolderOpen size={22} />
            </span>
            <span className="file-group-copy">
              <span className="file-group-title">
                {files.length} 个文件 · {formatSize(total)}
              </span>
              <span className="file-group-sub">
                {done}/{files.length} 已完成 · 点击展开
              </span>
            </span>
            {first.filePath && (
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
            <motion.span
              className="file-group-chevron"
              animate={{ rotate: expanded ? 180 : 0 }}
              transition={SWIFTUI_SMOOTH}
            >
              <ChevronDown size={16} />
            </motion.span>
          </button>

          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                className="file-group-list"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={SWIFTUI_SMOOTH}
              >
                {files.map((file) => {
                  const status =
                    file.status === 'done'
                      ? '已完成'
                      : file.status === 'failed'
                        ? '失败'
                        : file.direction === 'out'
                          ? '发送中'
                          : '接收中'
                  return (
                    <div className="file-group-row" key={file.id}>
                      <span className="file-group-ext">{fileExt(file.fileName)}</span>
                      <span className="file-group-detail">
                        <span className="file-group-name" title={file.fileName ?? ''}>
                          {file.fileName ?? '未命名文件'}
                        </span>
                        <span className="file-group-meta">
                          {formatSize(file.fileSize)} · {status}
                        </span>
                        <span className="file-group-path" title={file.filePath ?? ''}>
                          {file.filePath ?? '暂无本地路径'}
                        </span>
                      </span>
                      <span className="file-group-actions">
                        {file.filePath && (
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
                                  aria-label={`查看 ${file.fileName} 所在文件夹`}
                                  onClick={() => onReveal(file.filePath as string)}
                                >
                                  <FolderOpen size={14} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>所在文件夹</TooltipContent>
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
                          </>
                        )}
                      </span>
                    </div>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}
