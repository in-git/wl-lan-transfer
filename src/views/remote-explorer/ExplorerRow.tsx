import type { DragEvent, MouseEvent, PointerEvent, ReactNode } from 'react'
import { Download, Loader2, QrCode } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type { RemoteEntry } from '../../types'
import { formatDate, typeLabel } from './helpers'
import MacFolderIcon from './MacFolderIcon'

interface ExplorerRowProps {
  entry: RemoteEntry
  selected: boolean
  downloading: boolean
  zipping: boolean
  contextMenu: ReactNode
  onSelect: (event: MouseEvent) => void
  onDoubleClick: () => void
  onContextMenu: () => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onDragStart: (event: DragEvent) => void
  onDownload: () => void
  onShowQr: () => void
}

export default function ExplorerRow({
  entry,
  selected,
  downloading,
  zipping,
  contextMenu,
  onSelect,
  onDoubleClick,
  onContextMenu,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onDragStart,
  onDownload,
  onShowQr,
}: ExplorerRowProps) {
  const t = useT()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`explorer-row${entry.isDir ? ' dir' : ''}${selected ? ' selected' : ''}`}
          onClick={onSelect}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onPointerDown={onPointerDown}
          draggable
          onDragStart={onDragStart}
        >
          <span className="col-name">
            {entry.isDir ? (
              <MacFolderIcon size={18} />
            ) : (
              <FileTypeIcon fileName={entry.name} size={16} />
            )}
            <span className="explorer-row-name" title={entry.name}>
              {entry.name}
            </span>
          </span>
          <span className="col-date">{formatDate(entry.modified)}</span>
          <span className="col-type">{typeLabel(entry)}</span>
          <span className="col-size">{entry.isDir ? '' : formatSize(entry.size)}</span>
          <span className="col-action">
            <span className="explorer-actions compact">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="explorer-action"
                    aria-label={
                      entry.isDir
                        ? t('remote.zipDownloadNamed', { name: entry.name })
                        : t('remote.downloadNamed', { name: entry.name })
                    }
                    disabled={downloading || zipping}
                    draggable={false}
                    onDragStart={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation()
                      onDownload()
                    }}
                  >
                    {downloading ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Download size={14} />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {entry.isDir ? t('remote.zipDownload') : t('remote.download')}
                </TooltipContent>
              </Tooltip>
              {!entry.isDir && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="explorer-action"
                      aria-label={t('remote.shareQrNamed', { name: entry.name })}
                      draggable={false}
                      onDragStart={(event) => event.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation()
                        onShowQr()
                      }}
                    >
                      <QrCode size={14} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{t('remote.shareQr')}</TooltipContent>
                </Tooltip>
              )}
            </span>
          </span>
        </div>
      </ContextMenuTrigger>
      {contextMenu}
    </ContextMenu>
  )
}
