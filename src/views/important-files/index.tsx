import { ExternalLink, FolderOpen, Star } from 'lucide-react'
import FileTypeIcon from '../../components/FileTypeIcon'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { fileKind, formatSize, formatTime } from '../../lib/format'
import type { ChatMessage } from '../../types'

interface ImportantFilesViewProps {
  files: ChatMessage[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleStar: (id: string) => void
}

export default function ImportantFilesView({
  files,
  onOpen,
  onReveal,
  onToggleStar,
}: ImportantFilesViewProps) {
  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          <Star size={18} fill="currentColor" />
          <span>重要文件</span>
          <em>({files.length})</em>
        </div>
      </header>

      <div className="important-list">
        {files.length === 0 ? (
          <div className="important-empty">
            <Star size={36} />
            <h3>还没有重要文件</h3>
            <p>在聊天消息或文件列表上点击星标图标即可添加</p>
          </div>
        ) : (
          files.map((file) => {
            const path = file.filePath
            const missing = !path
            const kind = fileKind(file.fileName ?? '')
            return (
              <div className="important-item" key={file.id}>
                <span className="important-icon">
                  <FileTypeIcon fileName={file.fileName} size={30} />
                </span>
                <div className="important-info">
                  <div className="important-name" title={file.fileName ?? ''}>
                    {file.fileName ?? '未命名文件'}
                  </div>
                  <div className="important-meta">
                    <span>{formatSize(file.fileSize)}</span>
                    <span>·</span>
                    <span>{formatTime(file.senderTs || file.ts)}</span>
                    <span>·</span>
                    <span>{file.peerName}</span>
                    <span>·</span>
                    <span>{kind}</span>
                  </div>
                  <div className="important-path" title={path ?? ''}>
                    {path ?? '文件已失效'}
                  </div>
                </div>
                <div className="important-actions">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="打开"
                        disabled={missing}
                        onClick={() => path && onOpen(path)}
                      >
                        <ExternalLink size={15} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>打开</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="打开所在文件夹"
                        disabled={missing}
                        onClick={() => path && onReveal(path)}
                      >
                        <FolderOpen size={15} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>打开所在文件夹</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="取消星标"
                        onClick={() => onToggleStar(file.id)}
                      >
                        <Star size={16} fill="currentColor" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>取消星标</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
