import { ChevronDown, ChevronUp, X } from 'lucide-react'
import FileTypeIcon from '../../../components/file/FileTypeIcon'
import { Button } from '../../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { useT } from '../../../i18n'
import { formatSize } from '../../../lib/format'
import type { PendingFile } from '../paste-files'
import { PREVIEW_RENDER_LIMIT, THUMBNAIL_MAX_FILES } from './helpers'

interface ComposerPreviewsProps {
  files: PendingFile[]
  collapsed: boolean
  failedThumbs: Set<string>
  onToggleCollapsed: () => void
  onThumbError: (path: string) => void
  onRemove: (path: string) => void
}

/** 待发送文件缩略图预览条 */
export default function ComposerPreviews({
  files,
  collapsed,
  failedThumbs,
  onToggleCollapsed,
  onThumbError,
  onRemove,
}: ComposerPreviewsProps) {
  const t = useT()
  const visible = files.slice(0, PREVIEW_RENDER_LIMIT)
  const hiddenCount = files.length - visible.length
  // 文件过多时不加载图片缩略图，避免同时解码大量原图卡住界面
  const useThumbs = files.length <= THUMBNAIL_MAX_FILES

  return (
    <div className="composer-previews" role="list" aria-label={t('chat.pendingPreview')}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="previews-collapse-btn"
            aria-label={collapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
            onClick={onToggleCollapsed}
          >
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {collapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
        </TooltipContent>
      </Tooltip>
      {!collapsed && visible.map((pf) => (
        <div key={pf.path} className="pending-item pending-thumb-item" role="listitem" title={pf.name}>
          {useThumbs && pf.isImage && pf.thumbSrc && !failedThumbs.has(pf.path) ? (
            <img
              className="pending-thumb-img"
              src={pf.thumbSrc}
              alt={pf.name}
              draggable={false}
              onError={() => onThumbError(pf.path)}
            />
          ) : (
            <div className="pending-file-tile">
              {pf.size != null && (
                <span className="pending-file-size">{formatSize(pf.size)}</span>
              )}
              <FileTypeIcon fileName={pf.name} size={30} />
            </div>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="pending-remove-abs"
            aria-label={t('chat.remove')}
            onClick={() => onRemove(pf.path)}
          >
            <X size={12} />
          </Button>
        </div>
      ))}
      {!collapsed && hiddenCount > 0 && (
        <div className="pending-item pending-thumb-item" role="listitem">
          <div className="pending-file-tile">
            <span className="pending-file-size">+{hiddenCount}</span>
          </div>
        </div>
      )}
    </div>
  )
}
