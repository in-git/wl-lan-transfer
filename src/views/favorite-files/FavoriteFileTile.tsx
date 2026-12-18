import FileTile from '../../components/file/FileTile'
import { formatTime } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'
import type { FavoriteFileView } from './types'

interface FavoriteFileTileProps {
  file: ChatMessage
  fileView: FavoriteFileView
  /** 不传时按 fileView 取默认值；弹窗内固定传 'card' */
  variant?: 'card' | 'list'
  showFavorite?: boolean
  missingFiles: Set<string>
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload?: (path: string) => void
  onShare: (file: ChatMessage) => void
  onShowQr: (path: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  onRetryFile?: (file: ChatMessage) => void
}

export default function FavoriteFileTile({
  file,
  fileView,
  variant,
  showFavorite = true,
  missingFiles,
  onOpen,
  onOpenImage,
  onDownload,
  onShare,
  onShowQr,
  onNativeDrag,
  onToggleFavorite,
  onRetryFile,
}: FavoriteFileTileProps) {
  const t = useT()
  const path = file.filePath
  const missing = !path || missingFiles.has(path)
  const tileVariant = variant ?? (fileView === 'grid' ? 'card' : 'list')

  return (
    <FileTile
      file={file}
      missing={missing}
      favorited={file.favorited}
      variant={tileVariant}
      meta={
        <>
          {formatTime(file.senderTs || file.ts)} · {file.peerName}
          {missing ? ` · ${t('favorite.fileMissing')}` : ''}
        </>
      }
      onOpen={onOpen}
      onOpenImage={onOpenImage}
      onDownload={!missing ? onDownload : undefined}
      onShare={path && !missing ? () => void onShare(file) : undefined}
      onShowQr={path && !missing ? () => onShowQr(path) : undefined}
      onNativeDrag={onNativeDrag ? (target) => onNativeDrag(target, false) : undefined}
      onToggleFavorite={showFavorite ? () => onToggleFavorite(file.id) : undefined}
      onRetry={
        file.status === 'failed' && onRetryFile ? () => onRetryFile(file) : undefined
      }
    />
  )
}
