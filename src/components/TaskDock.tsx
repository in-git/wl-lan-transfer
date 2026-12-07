import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Download, Eye, Pause, Play, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { formatSize } from '../lib/format'
import type { RemoteDownloadEvent, SharedDownloadEvent } from '../types'

interface TaskDockProps {
  remoteTasks: RemoteDownloadEvent[]
  sharedTasks: SharedDownloadEvent[]
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string) => void
  onPauseShared: (id: string) => void
  onResumeShared: (id: string) => void
  onCancelShared: (id: string) => void
  onDismiss: (id: string) => void
  onDismissShared: (id: string) => void
}

const finishedStatus = new Set(['done', 'failed', 'canceled'])

const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

const statusLabel = (status: string, shared: boolean) => {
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

function TaskRow({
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
}: {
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
}) {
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

/** 顶部右侧传输任务入口：图标 + 悬停提示 + 弹层，同时展示双方下载任务 */
export function TaskDock({
  remoteTasks,
  sharedTasks,
  onPause,
  onResume,
  onCancel,
  onPauseShared,
  onResumeShared,
  onCancelShared,
  onDismiss,
  onDismissShared,
}: TaskDockProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const total = remoteTasks.length + sharedTasks.length
  const active = [...remoteTasks, ...sharedTasks].filter(
    (task) => task.status === 'downloading' || task.status === 'paused',
  ).length

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className="task-dock" ref={rootRef}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={`titlebar-btn task-dock-trigger${open ? ' active' : ''}`}
            aria-label="传输任务"
            aria-haspopup="dialog"
            aria-expanded={open}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={() => setOpen((value) => !value)}
          >
            <Download size={15} />
            {active > 0 && (
              <span className="task-dock-badge">{active > 99 ? '99+' : active}</span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>传输任务</TooltipContent>
      </Tooltip>
      {open && (
        <div className="task-dock-popover" role="dialog" aria-label="传输任务">
          <div className="task-dock-head">
            <span>传输任务</span>
            <em>{total}</em>
          </div>
          <div className="task-dock-list">
            {total === 0 && <div className="task-dock-empty">暂无传输任务</div>}
            {remoteTasks.map((task) => (
              <TaskRow
                key={`remote-${task.id}`}
                fileName={task.fileName}
                peerName={task.peerName}
                total={task.total}
                received={task.received}
                status={task.status}
                shared={false}
                onPause={() => onPause(task.id)}
                onResume={() => onResume(task.id)}
                onCancel={() => onCancel(task.id)}
                onDismiss={() => onDismiss(task.id)}
              />
            ))}
            {sharedTasks.map((task) => (
              <TaskRow
                key={`shared-${task.id}`}
                fileName={task.fileName}
                peerName={task.peerName}
                total={task.total}
                received={task.received}
                status={task.status}
                shared
                onPause={() => onPauseShared(task.id)}
                onResume={() => onResumeShared(task.id)}
                onCancel={() => onCancelShared(task.id)}
                onDismiss={() => onDismissShared(task.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
