import { AlertCircle, Check, Download, Eye, Pause, Play, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { formatSize } from '../../lib/format'
import { t as translate, useT } from '../../i18n'

export const finishedStatus = new Set(['done', 'failed', 'canceled', 'missing', 'abandoned'])

export const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

export const statusLabel = (status: string, shared: boolean) => {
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
    case 'missing':
    case 'abandoned':
      return translate('task.statusFailed')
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
  const t = useT()
  const finished = finishedStatus.has(status)
  const percent = status === 'done' ? 100 : percentOf(total, received)
  const meta =
    status === 'downloading' || status === 'paused'
      ? total > 0
        ? `${formatSize(received)} / ${formatSize(total)}`
        : t('task.received', { size: formatSize(received) })
      : statusLabel(status, shared)
  const pauseLabel = shared ? t('task.pauseShared') : t('task.pause')
  const resumeLabel = shared ? t('task.resumeShared') : t('task.resume')
  const cancelLabel = shared ? t('task.cancelSharedDownload') : t('task.cancelDownload')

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
            <TooltipContent side="top">{pauseLabel}</TooltipContent>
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
            <TooltipContent side="top">{resumeLabel}</TooltipContent>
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
            <TooltipContent side="top">{cancelLabel}</TooltipContent>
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
            <TooltipContent side="top">{t('task.removeRecord')}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
