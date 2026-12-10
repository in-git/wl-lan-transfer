import { convertFileSrc } from '@tauri-apps/api/core'
import FileTypeIcon from './FileTypeIcon'
import { fileKind, formatSize } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileFolderCardProps {
  files: ChatMessage[]
  missingFiles: Set<string>
  onOpenFile: (file: ChatMessage) => void
  onShowAll: () => void
}

/** 收藏文件按批次聚合后的文件夹卡片：2x2 缩略格，超出部分收进 +N */
export default function FileFolderCard({
  files,
  missingFiles,
  onOpenFile,
  onShowAll,
}: FileFolderCardProps) {
  const t = useT()
  const totalSize = files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const hasMore = files.length > 3
  const cells = hasMore ? files.slice(0, 3) : files

  return (
    <div className="file-folder-card">
      <div className="file-folder-grid">
        {Array.from({ length: 4 }, (_, index) => {
          const file = cells[index]
          if (file) {
            const missing = !file.filePath || missingFiles.has(file.filePath)
            const thumbnail = !missing && fileKind(file.fileName) === 'image'
            return (
              <button
                key={file.id}
                type="button"
                className={`file-folder-cell${missing ? ' is-missing' : ''}`}
                title={file.fileName ?? undefined}
                aria-label={file.fileName ?? undefined}
                onClick={() => onOpenFile(file)}
              >
                {thumbnail ? (
                  <img
                    className="file-folder-thumb"
                    src={convertFileSrc(file.filePath as string)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                ) : (
                  <FileTypeIcon fileName={file.fileName} size={18} />
                )}
              </button>
            )
          }
          if (hasMore && index === 3) {
            return (
              <button
                key="more"
                type="button"
                className="file-folder-cell is-more"
                aria-label={t('chat.viewAllFiles')}
                onClick={onShowAll}
              >
                +{files.length - 3}
              </button>
            )
          }
          return <span key={`empty-${index}`} className="file-folder-cell is-empty" />
        })}
      </div>
      <div className="file-folder-meta">
        <span>{t('chat.fileCount', { count: files.length })}</span>
        <span>{formatSize(totalSize)}</span>
      </div>
    </div>
  )
}
