import { AlertCircle, Check, Download, Eye, Pause, Play, X } from 'lucide-react'
import { formatSize } from '../../lib/format'

export const finishedStatus = new Set(['done', 'failed', 'canceled'])

export const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

export const statusLabel = (status: string, shared: boolean) => {
  switch (status) {
    case 'downloading':
      return shared ? '对方正在下载' : '下载中'
    case 'paused':
      return '已暂停'
    case 'done':
      return '已完成'
    case 'failed':
      return '失败'
    case 'canceled':
      return '已取消'
    default:
      return ''
  }
}

interface TaskRowProps {
  fileName: string
  peerName: string
  total: number
  received: number
  status: string
  shared: boolean
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  onDismiss: () => void
}

export default function TaskRow({
  fileName,
  peerName,
  total,
  received,
  status,
  shared,
  onPause,
  onResume,
  onCancel,
  onDismiss,
}: TaskRowProps) {
  const finished = finishedStatus.has(status)
  const percent = status === 'done' ? 100 : percentOf(total, received)
  const meta =
    status === 'downloading' || status === 'paused'
      ? total > 0
        ? `${formatSize(received)} / ${formatSize(total)}`
        : `已接收 ${formatSize(received)}`
      : statusLabel(status, shared)

  return (
    <div className={`task-row${finished ? ' finished' : ''}`}>
      <span className={`task-row-icon${status === 'failed' ? ' error' : ''}`}>
        {status === 'done' ? (
          <Check size={13} />
        ) : status === 'failed' ? (
          <AlertCircle size={13} />
        ) : shared ? (
          <Eye size={13} />
        ) : (
          <Download size={13} />
        )}
      </span>
      <div className="task-row-main">
        <div className="task-row-title" title={fileName}>
          {fileName}
        </div>
        <div className="task-row-sub">
          <span>
            {shared ? '对方' : '来自'}「{peerName || '对方设备'}」
          </span>
          <span className="task-row-meta">{meta}</span>
        </div>
        {!finished && (
          <div className="task-progress" role="progressbar" aria-valuenow={percent}>
            <span style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
      <div className="task-row-actions">
        {status === 'downloading' && (
          <button
            type="button"
            title={shared ? '暂停对方下载' : '暂停'}
            aria-label={shared ? '暂停对方下载' : '暂停下载'}
            onClick={onPause}
          >
            <Pause size={13} />
          </button>
        )}
        {status === 'paused' && (
          <button
            type="button"
            title={shared ? '继续对方下载' : '继续'}
            aria-label={shared ? '继续对方下载' : '继续下载'}
            onClick={onResume}
          >
            <Play size={13} />
          </button>
        )}
        {!finished && (
          <button
            type="button"
            title={shared ? '取消对方下载' : '取消下载'}
            aria-label={shared ? '取消对方下载' : '取消下载'}
            onClick={onCancel}
          >
            <X size={13} />
          </button>
        )}
        {finished && (
          <button
            type="button"
            title="移除记录"
            aria-label="移除记录"
            onClick={onDismiss}
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  )
}
