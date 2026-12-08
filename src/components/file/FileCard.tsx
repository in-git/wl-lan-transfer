import type { DragEvent, ReactNode } from 'react'
import FileTypeIcon from './FileTypeIcon'
import { fileExt, formatSize, formatSpeed, type FileTier } from '../../lib/format'
import { useTransferSpeed } from '../../hooks/useTransferSpeed'
import { useT } from '../../i18n'

interface FileCardProps {
  fileName?: string | null
  size: number
  /** 小 / 中 / 大三档，决定徽标、速度与进度条颜色 */
  tier: FileTier
  /** 页脚状态文案：已完成、发送失败、正在发送 · 62% 等 */
  statusText: string
  /** 状态颜色类名，如 failed */
  statusClassName?: string
  transferred?: number
  /** 是否处于发送 / 接收中，用于计算速度 */
  active?: boolean
  paused?: boolean
  /** 页脚右侧操作，悬停淡入 */
  actions?: ReactNode
  /** 操作常驻（如传输中的暂停按钮） */
  actionsAlways?: boolean
  className?: string
  onClick?: () => void
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
}

/** 聊天文件消息：纸质文档卡 */
export default function FileCard({
  fileName,
  size,
  tier,
  statusText,
  statusClassName,
  transferred = 0,
  active = false,
  paused = false,
  actions,
  actionsAlways,
  className,
  onClick,
  draggable,
  onDragStart,
}: FileCardProps) {
  const t = useT()
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : 0
  const showProgress = (active || paused) && size > 0 && percent < 100
  const speed = useTransferSpeed(transferred, active)
  const speedText = active && percent < 100 ? formatSpeed(speed) : ''
  const chip =
    tier === 'large'
      ? t('chat.fileTierLarge')
      : tier === 'medium'
        ? t('chat.fileTierMedium')
        : t('chat.fileTierSmall')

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
        <span className="paper-chip">{chip}</span>
      </div>
      <div className="paper-dash" />
      <div className="paper-foot">
        <span className={`paper-status${statusClassName ? ` ${statusClassName}` : ''}`}>
          {statusText}
          {speedText && <span className="paper-speed"> · {speedText}</span>}
        </span>
        {actions && (
          <div className={`paper-actions${actionsAlways ? ' always' : ''}`}>{actions}</div>
        )}
      </div>
      {showProgress && (
        <div className="paper-progress">
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  )
}
