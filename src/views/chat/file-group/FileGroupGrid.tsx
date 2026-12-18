import { QrCode, Save, Share2, Star } from 'lucide-react'
import { ContextMenuContent, ContextMenuItem } from '../../../components/ui/context-menu'
import FileTypeIcon from '../../../components/file/FileTypeIcon'
import FileTile from '../../../components/file/FileTile'
import FileGridMore from '../FileGridMore'
import { useT } from '../../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../../types'
import type { FileGroupActionLock } from './types'
import LazyPreview from './LazyPreview'
import type { GridResizeHandlers } from './useGridResize'

interface FileGroupGridProps {
  batch: BatchUploadMessage
  tiles: ChatMessage[]
  overflowFiles: ChatMessage[]
  extra: number
  hasOverflow: boolean
  missingFiles: Set<string>
  gridWidth: number | null
  resizing: boolean
  resizeHandlers: GridResizeHandlers
  isOut: boolean
  lock: FileGroupActionLock
  lockKey: (action: string) => string
  openModal: () => void
  setQrPath: (path: string) => void
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onShareFile: (file: ChatMessage) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
}

export default function FileGroupGrid({
  batch,
  tiles,
  overflowFiles,
  extra,
  hasOverflow,
  missingFiles,
  gridWidth,
  resizing,
  resizeHandlers,
  isOut,
  lock,
  lockKey,
  openModal,
  setQrPath,
  onOpen,
  onOpenImage,
  onDownload,
  onSaveAs,
  onShareFile,
  onNativeDrag,
  onToggleFavorite,
}: FileGroupGridProps) {
  const t = useT()
  const { busy, pending, run } = lock
  const startResize = resizeHandlers.onPointerDown
  const moveResize = resizeHandlers.onPointerMove
  const endResize = resizeHandlers.onPointerUp

  return (
        <div
          className={`file-grid${resizing ? ' is-resizing' : ''}`}
          style={gridWidth ? { width: gridWidth } : undefined}
          role="group"
          aria-label={t('chat.fileCount', { count: batch.total })}
        >
          <div
            className={`rich-text-resize-handle ${isOut ? 'is-left' : 'is-right'}`}
            role="separator"
            aria-orientation="vertical"
            onPointerDown={startResize}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
          >
            <span />
          </div>
          {tiles.map((file) => {
            const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
            const size = file.fileSize ?? 0
            const percent = size > 0 ? Math.min(100, Math.round(((file.transferred ?? (file.status === 'done' ? size : 0)) / size) * 100)) : 0
            const badge = missing
              ? t('chat.expiredShort')
              : file.status === 'canceled'
                ? t('chat.canceledShort')
                : file.status === 'failed'
                  ? t('chat.failedShort')
                  : file.status === 'sending' || file.status === 'receiving' || file.status === 'paused'
                    ? `${percent}%`
                    : ''
            const canUse = Boolean(file.filePath && !missing)
            // 已取消的文件仅保留删除，不提供打开 / 另存为 / 分享等操作
            const fileCanceled = file.status === 'canceled'
            const tileUsable = canUse && !fileCanceled
            return (
              <FileTile
                key={file.id}
                file={file}
                missing={missing}
                variant="grid"
                onOpen={
                  tileUsable
                    ? (path) => void run(lockKey(`open:${file.id}`), () => onOpen(path))
                    : undefined
                }
                onOpenImage={
                  tileUsable
                    ? (path) => void run(lockKey(`open-image:${file.id}`), () => onOpenImage(path))
                    : undefined
                }
                onDownload={
                  tileUsable
                    ? (path) => void run(lockKey(`download:${file.id}`), () => onDownload(path))
                    : undefined
                }
                onShare={
                  tileUsable
                    ? () => void run(lockKey(`share:${file.id}`), () => onShareFile(file))
                    : undefined
                }
                onShowQr={
                  tileUsable
                    ? () => void run(lockKey(`qr:${file.id}`), () => setQrPath(file.filePath as string))
                    : undefined
                }
                onShowDetails={() => void run(lockKey('view-files'), openModal)}
                onNativeDrag={tileUsable ? (path) => onNativeDrag(path, false) : undefined}
                disabled={busy}
                contextMenu={
                  <ContextMenuContent>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`save-as:${file.id}`), () =>
                          onSaveAs(file.filePath as string, file.fileName ?? undefined),
                        )
                      }}
                    >
                      <Save size={14} />
                      {t('chat.saveAs')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`share:${file.id}`), () => onShareFile(file))
                      }}
                    >
                      <Share2 size={14} />
                      {t('chat.share')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || fileCanceled}
                      onSelect={() =>
                        void run(lockKey(`favorite:${file.id}`), () => onToggleFavorite(file.id))
                      }
                    >
                      <Star size={14} fill={file.favorited ? 'currentColor' : 'none'} />
                      {file.favorited ? t('chat.unfavorite') : t('chat.favorite')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={busy || !tileUsable}
                      onSelect={() => {
                        if (busy || !tileUsable) return
                        void run(lockKey(`qr:${file.id}`), () => setQrPath(file.filePath as string))
                      }}
                    >
                      <QrCode size={14} />
                      {t('chat.qrCode')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                }
              >
                {badge && (
                  <span className={`file-grid-badge${file.status === 'failed' ? ' is-failed' : ''}`}>
                    {badge}
                  </span>
                )}
              </FileTile>
            )
          })}
          {hasOverflow && (
            <FileGridMore
              files={overflowFiles}
              extraCount={extra}
              missingFiles={missingFiles}
              onOpen={() => void run(lockKey('view-files'), openModal)}
              disabled={busy}
            />
          )}
        </div>
  )
}
