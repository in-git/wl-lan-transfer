import { Ban, Check, Pause } from 'lucide-react'
import FileActions from '../FileActions'
import TransferFlow from '../TransferFlow'
import PaperCardShell from './PaperCardShell'
import { useFileCardStats } from './useFileCardStats'
import type { FileCardProps } from './types'

/** 大文件卡：≥1GB，环形进度 + 传输动画 + 底部操作栏 */
export default function LargeFileCard({
  fileName,
  size,
  statusText,
  statusClassName,
  transferred = 0,
  durationMs = 0,
  active = false,
  paused = false,
  offlinePaused = false,
  isOut = true,
  peerPlatform,
  actions = [],
  transferActions = [],
  className,
  onClick,
  draggable,
  onDragStart,
}: FileCardProps) {
  const stats = useFileCardStats({
    size,
    transferred,
    durationMs,
    active,
    paused,
    offlinePaused,
    status: statusClassName,
  })
  // 环形进度主题色：传输中蓝、暂停黄、失败红、成功绿、已取消灰
  const ringState = stats.isDone
    ? ' is-done'
    : statusClassName === 'failed'
      ? ' is-failed'
      : stats.isCanceled
        ? ' is-canceled'
        : stats.pausedView
          ? ' is-paused'
          : ''
  const ringContent = (
    <>
      <svg viewBox="0 0 44 44">
        <circle className="paper-ring-track" cx="22" cy="22" r="18" />
        <circle
          className={`paper-ring-value${ringState}`}
          cx="22"
          cy="22"
          r="18"
          style={{ strokeDashoffset: offlinePaused ? 113.1 : 113.1 * (1 - stats.percent / 100) }}
        />
      </svg>
      <span className={`paper-ring-label${ringState}`}>
        {stats.isDone ? (
          <Check size={16} strokeWidth={3} />
        ) : stats.isCanceled ? (
          <Ban size={15} strokeWidth={3} />
        ) : offlinePaused ? (
          <Pause size={15} strokeWidth={3} />
        ) : (
          `${stats.percent}%`
        )}
      </span>
    </>
  )
  // 已取消：底部栏显示取消原因（如“对方取消发送”）
  const terminalStatus = stats.isCanceled ? statusText : ''
  const showBottomBar = Boolean(
    terminalStatus || stats.bottomText || transferActions.length > 0 || actions.length > 0,
  )
  return (
    <PaperCardShell
      tier="large"
      fileName={fileName}
      size={size}
      className={className}
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
      trailing={
        <div className="paper-ring" aria-hidden="true">
          {ringContent}
        </div>
      }
    >
      <div className="paper-dash" />
      {(active || paused) && (
        <div className={`paper-foot paper-transfer-row${paused ? ' is-paused' : ''}`}>
          <TransferFlow
            speed={stats.speed}
            paused={paused}
            out={isOut}
            peerPlatform={peerPlatform}
          />
        </div>
      )}
      {showBottomBar && (
        <div className="paper-bottom-actions">
          {terminalStatus ? (
            <span className={`paper-status${statusClassName ? ` ${statusClassName}` : ''}`}>
              <span className="paper-status-text">{terminalStatus}</span>
            </span>
          ) : (
            stats.bottomText &&
            (stats.isDone ? (
              <span className="paper-bottom-time">{stats.bottomText}</span>
            ) : (
              <span className={`paper-transfer-info${paused ? ' is-paused' : ''}`}>
                {stats.bottomText}
              </span>
            ))
          )}
          {(transferActions.length > 0 || actions.length > 0) && (
            <FileActions
              className="file-actions file-actions-icons"
              actions={[...transferActions, ...actions]}
            />
          )}
        </div>
      )}
    </PaperCardShell>
  )
}
