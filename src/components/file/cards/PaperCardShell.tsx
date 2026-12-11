import type { DragEvent, ReactNode } from 'react'
import FileTypeIcon from '../FileTypeIcon'
import { fileExt, formatSize, type FileTier } from '../../../lib/format'
import { useT } from '../../../i18n'

interface PaperCardShellProps {
  tier: FileTier
  fileName?: string | null
  size: number
  /** 大文件的环形进度，渲染在标题行右侧 */
  trailing?: ReactNode
  className?: string
  onClick?: () => void
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
  children: ReactNode
}

/** 三档文件卡共用的纸页外壳：图标、文件名、扩展名与大小 */
export default function PaperCardShell({
  tier,
  fileName,
  size,
  trailing,
  className,
  onClick,
  draggable,
  onDragStart,
  children,
}: PaperCardShellProps) {
  const t = useT()
  return (
    <div
      className={`file-card paper-file-card tier-${tier}${className ? ` ${className}` : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={
        onClick
          ? (event) => {
              // 卡片内的按钮点击不触发整卡打开
              if ((event.target as HTMLElement).closest('button, a, input, textarea')) return
              onClick()
            }
          : undefined
      }
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onClick()
              }
            }
          : undefined
      }
    >
      <div className="paper-top">
        <div className="file-icon file-icon-mini">
          <FileTypeIcon fileName={fileName} size={18} />
        </div>
        <div className="file-main">
          <div className="file-name" title={fileName ?? ''}>
            {fileName ?? t('file.untitled')}
          </div>
          <div className="paper-meta">
            {fileExt(fileName)} · {formatSize(size)}
          </div>
        </div>
        {trailing}
      </div>
      {children}
    </div>
  )
}
