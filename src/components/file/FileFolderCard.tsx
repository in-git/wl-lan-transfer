import { convertFileSrc } from '@tauri-apps/api/core'
import { Folder, Star } from 'lucide-react'
import FileTypeIcon from './FileTypeIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { fileKind, formatSize } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileFolderCardProps {
  files: ChatMessage[]
  missingFiles: Set<string>
  onOpenFile: (file: ChatMessage) => void
  onShowAll: () => void
  /** 整体取消收藏：同一个批次在卡片上一次性处理 */
  onUnfavorite: () => void
  /** 批次收藏的文件总数，缺省按当前文件数 */
  total?: number
  /** 批次收藏的总大小，缺省按当前文件求和 */
  totalSize?: number
  /** grid：2x2 缩略格；list：收藏列表里的一行 */
  variant?: 'grid' | 'list'
}

/** 收藏文件按批次聚合后的文件夹卡片：2x2 缩略格，超出部分收进 +N */
export default function FileFolderCard({
  files,
  missingFiles,
  onOpenFile,
  onShowAll,
  onUnfavorite,
  total,
  totalSize: totalSizeProp,
  variant = 'grid',
}: FileFolderCardProps) {
  const t = useT()
  const totalCount = total ?? files.length
  const totalSize = totalSizeProp ?? files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const hasMore = totalCount > 3
  const cells = hasMore ? files.slice(0, 3) : files
  const unfavoriteButton = (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="file-folder-unfavorite"
          aria-label={t('file.unfavorite')}
          onClick={(event) => {
            event.stopPropagation()
            onUnfavorite()
          }}
        >
          <Star size={13} fill="currentColor" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{t('file.unfavorite')}</TooltipContent>
    </Tooltip>
  )

  if (variant === 'list') {
    return (
      <div className="file-folder-card is-list" onClick={onShowAll}>
        <button
          type="button"
          className="file-folder-list-main"
          onClick={(event) => {
            event.stopPropagation()
            onShowAll()
          }}
        >
          <span className="file-folder-list-icon">
            <Folder size={20} />
          </span>
          <span className="file-folder-list-text">
            <span className="file-folder-list-name">
              {t('chat.fileCount', { count: totalCount })}
            </span>
            <span className="file-folder-list-size">{formatSize(totalSize)}</span>
          </span>
        </button>
        {unfavoriteButton}
      </div>
    )
  }

  return (
    <div className="file-folder-card" onClick={onShowAll}>
      <div className="file-folder-grid">
        {Array.from({ length: 4 }, (_, index) => {
          const file = cells[index]
          if (file) {
            const missing = !file.filePath || missingFiles.has(file.filePath)
            const thumbnail = !missing && fileKind(file.fileName) === 'image'
            return (
              <Tooltip key={file.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={`file-folder-cell${missing ? ' is-missing' : ''}`}
                    aria-label={file.fileName ?? undefined}
                    onClick={(event) => {
                      event.stopPropagation()
                      onOpenFile(file)
                    }}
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
                      <span className="file-folder-cell-info">
                        <FileTypeIcon fileName={file.fileName} size={18} />
                        {file.fileName ? (
                          <span className="file-folder-cell-name">{file.fileName}</span>
                        ) : null}
                        {(file.fileSize ?? 0) > 0 ? (
                          <span className="file-folder-cell-size">{formatSize(file.fileSize)}</span>
                        ) : null}
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                {file.fileName ? <TooltipContent>{file.fileName}</TooltipContent> : null}
              </Tooltip>
            )
          }
          if (hasMore && index === 3) {
            return (
              <button
                key="more"
                type="button"
                className="file-folder-cell is-more"
                aria-label={t('chat.viewAllFiles')}
                onClick={(event) => {
                  event.stopPropagation()
                  onShowAll()
                }}
              >
                +{totalCount - 3}
              </button>
            )
          }
          return <span key={`empty-${index}`} className="file-folder-cell is-empty" />
        })}
      </div>
      <div className="file-folder-meta">
        <span>{t('chat.fileCount', { count: totalCount })}</span>
        <span className="file-folder-meta-end">
          <span>{formatSize(totalSize)}</span>
          {unfavoriteButton}
        </span>
      </div>
    </div>
  )
}
