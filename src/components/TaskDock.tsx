import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Download, Eye, Pause, Play, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { formatSize } from '../lib/format'
import { t as translate, useT } from '../i18n'
import type { RemoteDownloadEvent, SharedDownloadEvent } from '../types'

interface TaskDockProps {
  remoteTasks: RemoteDownloadEvent[]
  sharedTasks?: SharedDownloadEvent[]
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string) => void
  onPauseShared?: (id: string) => void
  onResumeShared?: (id: string) => void
  onCancelShared?: (id: string) => void
  onDismiss: (id: string) => void
  onDismissShared?: (id: string) => void
  label?: string
  /** 弹层方向，up 用于底部工具栏，居中显示在触发按钮正上方 */
  placement?: 'down' | 'up'
}

const finishedStatus = new Set(['done', 'failed', 'canceled', 'missing', 'abandoned'])

const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

const statusLabel = (status: string, shared: boolean) => {
  switch (status) {
    case 'downloading':
      return shared ? translate('task.statusPeerDownloading') : translate('task.statusDownloading')
    case 'paused':
      return translate('task.statusPaused')
    case 'done':
      return translate('task.statusDone')
    case 'failed':
      return translate('task.statusFailed')
    case 'canceled':
      return translate('task.statusCanceled')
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
  const t = useT()
  const finished = finishedStatus.has(status)
  const percent = status === 'done' ? 100 : percentOf(total, received)
  const meta =
    status === 'downloading' || status === 'paused'
      ? total > 0
        ? `${formatSize(received)} / ${formatSize(total)}`
        : t('task.received', { size: formatSize(received) })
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
            {shared
              ? t('task.peerLabel', { name: peerName || t('app.peerDevice') })
              : t('task.fromPeer', { name: peerName || t('app.peerDevice') })}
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
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={shared ? t('task.pauseShared') : t('task.pauseDownload')}
                onClick={onPause}
              >
                <Pause size={13} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{shared ? t('task.pauseShared') : t('task.pause')}</TooltipContent>
          </Tooltip>
        )}
        {status === 'paused' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={shared ? t('task.resumeShared') : t('task.resumeDownload')}
                onClick={onResume}
              >
                <Play size={13} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{shared ? t('task.resumeShared') : t('task.resume')}</TooltipContent>
          </Tooltip>
        )}
        {!finished && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={shared ? t('task.cancelSharedDownload') : t('task.cancelDownload')}
                onClick={onCancel}
              >
                <X size={13} />
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {shared ? t('task.cancelSharedDownload') : t('task.cancelDownload')}
            </TooltipContent>
          </Tooltip>
        )}
        {finished && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t('task.removeRecord')}
                onClick={onDismiss}
              >
                <X size={13} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('task.removeRecord')}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
}

/** 顶部右侧传输任务入口：图标 + 悬停提示 + 弹层，同时展示双方下载任务 */
export function TaskDock({
  remoteTasks,
  sharedTasks = [],
  onPause,
  onResume,
  onCancel,
  onPauseShared = () => {},
  onResumeShared = () => {},
  onCancelShared = () => {},
  onDismiss,
  onDismissShared = () => {},
  label,
  placement = 'down',
}: TaskDockProps) {
  const t = useT()
  const title = label ?? t('task.transferTasks')
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ left: number; bottom: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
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

  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    if (placement === 'up' && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const width = 340
      const left = Math.min(
        Math.max(8, rect.left + rect.width / 2 - width / 2),
        Math.max(8, window.innerWidth - width - 8),
      )
      setAnchor({ left, bottom: window.innerHeight - rect.top + 8 })
    }
    setOpen(true)
  }

  return (
    <div className="task-dock" ref={rootRef}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            className={`inline-flex h-full w-[46px] items-center justify-center text-muted-foreground! transition-colors ease-spring hover:bg-muted! hover:text-foreground! task-dock-trigger${open ? ' active' : ''}`}
            aria-label={title}
            aria-haspopup="dialog"
            aria-expanded={open}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={toggle}
          >
            <Download size={15} />
            {active > 0 && (
              <span className="task-dock-badge">{active > 99 ? '99+' : active}</span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
      {open && (
        <div
          className={`task-dock-popover${placement === 'up' ? ' up' : ''}`}
          role="dialog"
          aria-label={title}
          style={
            placement === 'up' && anchor
              ? {
                  position: 'fixed',
                  top: 'auto',
                  right: 'auto',
                  left: anchor.left,
                  bottom: anchor.bottom,
                }
              : undefined
          }
        >
          <div className="task-dock-head">
            <span>{title}</span>
            <em>{total}</em>
          </div>
          <div className="task-dock-list">
            {total === 0 && <div className="task-dock-empty">{t('task.empty')}</div>}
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
