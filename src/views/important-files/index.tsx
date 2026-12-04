import { useState } from 'react'
import { ExternalLink, FolderOpen, Star } from 'lucide-react'
import FileActions from '../../components/FileActions'
import FileCard from '../../components/FileCard'
import FilePreviewModal from '../../components/FilePreview'
import { formatSize, formatTime } from '../../lib/format'
import type { ChatMessage } from '../../types'

interface ImportantFilesViewProps {
  files: ChatMessage[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleStar: (id: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
}

export default function ImportantFilesView({
  files,
  onOpen,
  onReveal,
  onToggleStar,
  onNativeDrag,
}: ImportantFilesViewProps) {
  const [previewFile, setPreviewFile] = useState<ChatMessage | null>(null)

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
            return (
              <div className="important-card" key={file.id}>
                <FileCard
                  fileName={file.fileName}
                  meta={
                    <>
                      {formatSize(file.fileSize)} · {formatTime(file.senderTs || file.ts)} · {file.peerName}
                    </>
                  }
                  path={path}
                  draggable={Boolean(path)}
                  onClick={path ? () => setPreviewFile(file) : undefined}
                  onDragStart={(event) => {
                    if (!path) return
                    event.preventDefault()
                    onNativeDrag?.(path, false)
                  }}
                >
                  <div
                    className="important-card-actions"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <FileActions
                      actions={[
                        {
                          icon: ExternalLink,
                          label: '打开',
                          tooltip: '打开',
                          onClick: () => path && onOpen(path),
                          disabled: missing,
                        },
                        {
                          icon: FolderOpen,
                          label: '打开所在文件夹',
                          tooltip: '打开所在文件夹',
                          onClick: () => path && onReveal(path),
                          disabled: missing,
                        },
                        {
                          icon: Star,
                          iconProps: { fill: 'currentColor' },
                          label: '取消星标',
                          tooltip: '取消星标',
                          onClick: () => onToggleStar(file.id),
                          className: 'starred',
                        },
                      ]}
                    />
                  </div>
                </FileCard>
              </div>
            )
          })
        )}
      </div>

      <FilePreviewModal
        open={Boolean(previewFile)}
        path={previewFile?.filePath ?? null}
        fileName={previewFile?.fileName}
        fileSize={previewFile?.fileSize}
        onClose={() => setPreviewFile(null)}
        onOpen={onOpen}
      />
    </section>
  )
}
