import FileActions from '../FileActions'
import PaperCardShell from './PaperCardShell'
import { useFileCardStats } from './useFileCardStats'
import type { FileCardProps } from './types'

interface CompactPaperCardProps extends FileCardProps {
  tier: 'small' | 'medium'
}

/** 小 / 中文件共用布局：线性进度条 + 页脚状态与操作 */
export default function CompactPaperCard({
  tier,
  fileName,
  size,
  statusText,
  statusClassName,
  transferred = 0,
  durationMs = 0,
  active = false,
  paused = false,
  offlinePaused = false,
  actions = [],
  className,
  onClick,
  draggable,
  onDragStart,
}: CompactPaperCardProps) {
  const stats = useFileCardStats({
    size,
    transferred,
    durationMs,
    active,
    paused,
    offlinePaused,
    status: statusClassName,
  })
  const hasStatusLine = Boolean(
    statusText || stats.speedText || stats.etaText || stats.elapsedText,
  )
  return (
    <PaperCardShell
      tier={tier}
      fileName={fileName}
      size={size}
      className={className}
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
    >
      <div className="paper-dash" />
      <div className="paper-foot">
        {hasStatusLine && (
          <span className={`paper-status${statusClassName ? ` ${statusClassName}` : ''}`}>
            <span className="paper-status-text">
              {statusText}
              {stats.speedText && (
                <span className="paper-speed">
                  {statusText ? ' · ' : ''}
                  {stats.speedText}
                </span>
              )}
              {stats.etaText && (
                <span className="paper-eta">
                  {statusText || stats.speedText ? ' · ' : ''}
                  {stats.etaText}
                </span>
              )}
              {stats.elapsedText && (
                <span className="paper-elapsed">
                  {statusText || stats.speedText || stats.etaText ? ' · ' : ''}
                  {stats.elapsedText}
                </span>
              )}
            </span>
          </span>
        )}
        {actions.length > 0 && (
          <div className="paper-actions">
            <FileActions actions={actions} />
          </div>
        )}
      </div>
      {stats.showProgress && (
        <div className="paper-progress">
          <span style={{ width: `${stats.percent}%` }} />
        </div>
      )}
    </PaperCardShell>
  )
}
