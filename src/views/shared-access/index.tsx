import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  CircleStop,
  Download,
  Eye,
  FolderOpen,
  LogIn,
  LogOut,
  Pause,
  Play,
  ShieldCheck,
  ShieldX,
  X,
} from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { t, useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type { SharedActivityEntry, SharedDownloadEvent } from '../../types'

interface SharedAccessViewProps {
  peerId: string
  peerName: string
  roots: string[]
  activity: SharedActivityEntry[]
  downloads: SharedDownloadEvent[]
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
  onDisconnect: (peerId: string) => void
  onBack: () => void
}

const kindIcon = (kind: string) => {
  switch (kind) {
    case 'request':
      return <LogIn size={13} />
    case 'grant':
      return <ShieldCheck size={13} />
    case 'deny':
      return <ShieldX size={13} />
    case 'browse':
      return <FolderOpen size={13} />
    case 'download':
      return <Download size={13} />
    case 'download-done':
      return <CheckCircle2 size={13} />
    case 'revoke':
    case 'ended':
      return <LogOut size={13} />
    default:
      return <Activity size={13} />
  }
}

const timeText = (ts: number) => {
  if (!ts) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

const shortTime = (ts: number) => {
  if (!ts) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** 连续操作归为一个批次，间隔超过 5 分钟或重新发起访问时开启新批次 */
const BATCH_GAP = 5 * 60 * 1000

const buildBatches = (items: SharedActivityEntry[]) => {
  const sorted = [...items].sort((a, b) => a.ts - b.ts)
  const batches: { start: number; end: number; items: SharedActivityEntry[] }[] = []
  for (const entry of sorted) {
    const last = batches[batches.length - 1]
    const startsNew =
      !last ||
      entry.ts - last.end > BATCH_GAP ||
      (entry.kind === 'request' && last.items.length > 0)
    if (startsNew) {
      batches.push({ start: entry.ts, end: entry.ts, items: [entry] })
    } else {
      last.items.push(entry)
      last.end = entry.ts
    }
  }
  return batches.reverse()
}

const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

const downloadStatus = (status: string) => {
  switch (status) {
    case 'downloading':
      return t('shared.downloading')
    case 'paused':
      return t('shared.paused')
    case 'done':
      return t('shared.completed')
    case 'failed':
      return t('shared.failed')
    case 'canceled':
      return t('shared.canceled')
    default:
      return status
  }
}

/** 被共享方查看访问者的操作轨迹与下载队列 */
export default function SharedAccessView({
  peerId,
  peerName,
  roots,
  activity,
  downloads,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
  onDisconnect,
  onBack,
}: SharedAccessViewProps) {
  const t = useT()
  const items = activity.filter((entry) => entry.peerId === peerId)
  const tasks = downloads.filter((task) => task.peerId === peerId)
  const activeTasks = tasks.filter(
    (task) => task.status === 'downloading' || task.status === 'paused',
  )
  const batches = buildBatches(items)

  return (
    <div className="remote-module shared-monitor">
      <header className="remote-module-head shared-monitor-head">
        <div className="remote-module-title">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="remote-module-back"
                aria-label={t('shared.backToChat')}
                onClick={onBack}
              >
                <ArrowLeft size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('shared.backToChat')}</TooltipContent>
          </Tooltip>
          <h1>{peerName || t('app.peerDevice')}</h1>
        </div>
        <div className="remote-module-head-actions">
          <span className="remote-module-badge shared-monitor-badge">
            <Eye size={15} />
            {t('shared.sharing')}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="shared-access-close"
                aria-label={t('shared.stopSharing')}
                onClick={() => onDisconnect(peerId)}
              >
                <CircleStop size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('shared.stopSharingHint')}</TooltipContent>
          </Tooltip>
        </div>
      </header>

      <div className="shared-monitor-roots">
        {roots.length === 0 && (
          <span className="shared-monitor-root">{t('shared.noFolders')}</span>
        )}
        {roots.map((root) => (
          <span key={root} className="shared-monitor-root" title={root}>
            <FolderOpen size={12} />
            {root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root}
          </span>
        ))}
      </div>

      <div className="remote-module-body shared-monitor-body">
        <section className="shared-monitor-section">
          <div className="shared-monitor-section-head">
            <span>
              <Activity size={14} />
              {t('shared.activity')}
            </span>
            <em>{items.length}</em>
          </div>
          <div className="shared-activity-list">
            {items.length === 0 && (
              <div className="shared-monitor-empty">{t('shared.noActivity')}</div>
            )}
            {batches.map((batch, index) => (
              <div key={`${batch.start}-${index}`} className="shared-activity-batch">
                <div className="shared-activity-batch-head">
                  <span>
                    {index === 0 ? t('shared.latestBatch') : t('shared.accessBatch')}
                  </span>
                  <em>
                    {shortTime(batch.start)}
                    {batch.end - batch.start >= 60_000
                      ? ` - ${shortTime(batch.end)}`
                      : ''}
                  </em>
                </div>
                {batch.items
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <div key={entry.id} className={`shared-activity-row ${entry.kind}`}>
                      <span className="shared-activity-icon">{kindIcon(entry.kind)}</span>
                      <div className="shared-activity-main">
                        <div className="shared-activity-detail">{entry.detail}</div>
                        <div className="shared-activity-time">{timeText(entry.ts)}</div>
                      </div>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </section>

        <section className="shared-monitor-section shared-download-section">
          <div className="shared-monitor-section-head">
            <span>
              <Download size={14} />
              {t('shared.downloadQueue')}
            </span>
            <em>{activeTasks.length}</em>
          </div>
          <div className="shared-download-list">
            {tasks.length === 0 && (
              <div className="shared-monitor-empty">{t('shared.noDownloads')}</div>
            )}
            {tasks.map((task) => {
              const percent = task.status === 'done' ? 100 : percentOf(task.total, task.received)
              const running = task.status === 'downloading' || task.status === 'paused'
              return (
                <div key={task.id} className={`shared-download-row ${task.status}`}>
                  <div className="shared-download-head">
                    <span className="shared-download-name" title={task.fileName}>
                      {task.fileName}
                    </span>
                    <span className="shared-download-status">
                      {downloadStatus(task.status)}
                    </span>
                  </div>
                  {running && (
                    <div className="task-progress" role="progressbar" aria-valuenow={percent}>
                      <span style={{ width: `${percent}%` }} />
                    </div>
                  )}
                  <div className="shared-download-foot">
                    <span>
                      {running
                        ? task.total > 0
                          ? `${formatSize(task.received)} / ${formatSize(task.total)}`
                          : t('shared.received', { size: formatSize(task.received) })
                        : formatSize(task.total)}
                    </span>
                    <span className="shared-download-buttons">
                      {task.status === 'downloading' && (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onPauseDownload(task.id)}
                        >
                          <Pause size={12} />
                          {t('shared.pause')}
                        </button>
                      )}
                      {task.status === 'paused' && (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onResumeDownload(task.id)}
                        >
                          <Play size={12} />
                          {t('shared.resume')}
                        </button>
                      )}
                      {running ? (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onCancelDownload(task.id)}
                        >
                          <X size={12} />
                          {t('common.cancel')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onDismissDownload(task.id)}
                        >
                          {t('shared.remove')}
                        </button>
                      )}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
