import { convertFileSrc } from '@tauri-apps/api/core'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { fileKind } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileGridMoreProps {
  files: ChatMessage[]
  extraCount: number
  missingFiles: Set<string>
  onOpen: () => void
  disabled?: boolean
}

/** 宫格第 9 格的未展示文件汇总块：3 个预览位 + +N */
export default function FileGridMore({
  files,
  extraCount,
  missingFiles,
  onOpen,
  disabled = false,
}: FileGridMoreProps) {
  const t = useT()
  return (
    <div
      className="file-grid-more"
      role="group"
      aria-label={t('chat.viewAllFiles', { count: extraCount })}
    >
      {[0, 1, 2].map((index) => {
        const file = files[index]
        if (!file) {
          return <span key={`empty-${index}`} className="file-grid-more-cell is-empty" />
        }
        const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
        const thumbnail =
          !missing && file.filePath && fileKind(file.fileName) === 'image'
        return (
          <Tooltip key={file.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`file-grid-more-cell${missing ? ' is-missing' : ''}`}
                aria-label={file.fileName ?? undefined}
                disabled={disabled}
                onClick={onOpen}
              >
                {thumbnail ? (
                  <img
                    className="file-grid-more-thumb"
                    src={convertFileSrc(file.filePath as string)}
                    alt=""
                    draggable={false}
                  />
                ) : (
                  <FileTypeIcon fileName={file.fileName} size={18} />
                )}
              </button>
            </TooltipTrigger>
            {file.fileName ? <TooltipContent>{file.fileName}</TooltipContent> : null}
          </Tooltip>
        )
      })}
      {extraCount > 0 ? (
        <button
          type="button"
          className="file-grid-more-cell is-more"
          aria-label={t('chat.viewAllFiles', { count: extraCount })}
          disabled={disabled}
          onClick={onOpen}
        >
          +{extraCount}
        </button>
      ) : (
        <span className="file-grid-more-cell is-empty" />
      )}
    </div>
  )
}
