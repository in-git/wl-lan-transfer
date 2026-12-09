import type { DragEvent, MouseEvent, PointerEvent, ReactNode } from 'react'
import { Check, Play } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { formatSize } from '../../lib/format'
import type { RemoteEntry } from '../../types'
import { isImageEntry, isVideoEntry } from './helpers'
import MacFolderIcon from './MacFolderIcon'
import MaterialFileIcon from './MaterialFileIcon'

interface ExplorerCardProps {
  entry: RemoteEntry
  selected: boolean
  preparing: boolean
  mediaUrl?: string
  mediaFailed: boolean
  contextMenu: ReactNode
  onSelect: (event: MouseEvent) => void
  onDoubleClick: () => void
  onContextMenu: () => void
  onPointerEnter: () => void
  onPointerLeave: () => void
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onDragStart: (event: DragEvent) => void
  onMediaError: () => void
}

export default function ExplorerCard({
  entry,
  selected,
  preparing,
  mediaUrl,
  mediaFailed,
  contextMenu,
  onSelect,
  onDoubleClick,
  onContextMenu,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onDragStart,
  onMediaError,
}: ExplorerCardProps) {
  const mediaReady =
    !entry.isDir &&
    (isImageEntry(entry) || isVideoEntry(entry)) &&
    Boolean(mediaUrl) &&
    !mediaFailed

  const renderPreview = () => {
    if (entry.isDir) return <MacFolderIcon size={54} />
    if (isImageEntry(entry) && mediaUrl && !mediaFailed) {
      return (
        <img src={mediaUrl} alt="" loading="lazy" draggable={false} onError={onMediaError} />
      )
    }
    if (isVideoEntry(entry) && mediaUrl && !mediaFailed) {
      return (
        <>
          <video
            src={mediaUrl}
            muted
            playsInline
            preload="metadata"
            draggable={false}
            onError={onMediaError}
          />
          <span className="explorer-video-play">
            <Play size={11} fill="currentColor" />
          </span>
        </>
      )
    }
    return <MaterialFileIcon fileName={entry.name} size={44} />
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`explorer-card${selected ? ' selected' : ''}`}
          data-explorer-path={entry.path}
          onClick={onSelect}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onPointerDown={onPointerDown}
          draggable
          onDragStart={onDragStart}
        >
          <div
            className={`explorer-card-preview${mediaReady ? ' is-media' : ''}${
              entry.isDir ? ' is-dir' : ''
            }`}
          >
            {renderPreview()}
            {preparing && !selected && (
              <span className="explorer-card-preparing" aria-hidden="true" />
            )}
          </div>
          {selected && (
            <span className="explorer-card-check">
              <Check size={11} strokeWidth={3} />
            </span>
          )}
          <div className="explorer-card-info">
            <div className="explorer-card-name" title={entry.name}>
              {entry.name}
            </div>
            {!entry.isDir && (
              <div className="explorer-card-meta">{formatSize(entry.size)}</div>
            )}
          </div>
        </div>
      </ContextMenuTrigger>
      {contextMenu}
    </ContextMenu>
  )
}
