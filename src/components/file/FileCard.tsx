import type { DragEvent, ReactNode } from 'react'
import FileTypeIcon from './FileTypeIcon'
import { fileExt, fileKind } from '../../lib/format'
import { useT } from '../../i18n'

interface FileCardProps {
  fileName?: string | null
  /** file-sub 行的内容（大小、状态、速度等） */
  meta: ReactNode
  /** file-sub 的状态类名，用于 done / failed 等颜色 */
  statusClassName?: string
  /** 完整本地路径，传入后显示在状态下方 */
  path?: string | null
  /** 追加到 file-card 的类名，如 large-file-card */
  className?: string
  /** 文件名下方的额外内容（进度条、操作按钮等） */
  children?: ReactNode
  /** 点击整张卡片时触发（如打开预览弹窗） */
  onClick?: () => void
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
}

/** 聊天文件、大文件与收藏文件共用的卡片外壳 */
export default function FileCard({
  fileName,
  meta,
  statusClassName,
  path,
  className,
  children,
  onClick,
  draggable,
  onDragStart,
}: FileCardProps) {
  const t = useT()
  const kind = fileKind(fileName)
  // CSS 锚点：image / video / audio 各自独立，其余 archive / file / doc 统一走 kind-archive 样式
  const visualKind = kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'archive'

  return (
    <div
      className={`file-card kind-${visualKind}${className ? ` ${className}` : ''}`}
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
      <div className="file-icon file-icon-mini">
        <FileTypeIcon fileName={fileName} size={28} />
      </div>
      <div className="file-main">
        <div className="file-name" title={fileName ?? ''}>
          {fileName ?? t('file.untitled')}
        </div>
        <div className={`file-sub${statusClassName ? ` ${statusClassName}` : ''}`}>{meta}</div>
        {path && (
          <div className="file-path" title={path}>
            {path}
          </div>
        )}
        {children}
      </div>
      <div className="file-ext">{fileExt(fileName)}</div>
    </div>
  )
}
