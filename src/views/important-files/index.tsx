import { ExternalLink, FolderOpen, Star } from 'lucide-react'
import FileActions from '../../components/FileActions'
import FileTypeIcon from '../../components/FileTypeIcon'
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
                <FileActions
                  className="important-actions"
                  actions={[
                    {
                      icon: ExternalLink,
                      iconSize: 15,
                      label: '打开',
                      tooltip: '打开',
                      onClick: () => path && onOpen(path),
                      disabled: missing,
                      buttonProps: { className: '' },
                    },
                    {
                      icon: FolderOpen,
                      iconSize: 15,
                      label: '打开所在文件夹',
                      tooltip: '打开所在文件夹',
                      onClick: () => path && onReveal(path),
                      disabled: missing,
                      buttonProps: { className: '' },
                    },
                    {
                      icon: Star,
                      iconProps: { fill: 'currentColor' },
                      iconSize: 16,
                      label: '取消星标',
                      tooltip: '取消星标',
                      onClick: () => onToggleStar(file.id),
                      buttonProps: { className: '' },
                    },
                  ]}
                />
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
