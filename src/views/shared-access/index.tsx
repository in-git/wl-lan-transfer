import { useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  CircleStop,
  Download,
  Eye,
  FolderOpen,
  Gauge,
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

const kindTag = (kind: string) => {
  switch (kind) {
    case 'request':
    case 'grant':
      return t('shared.connect')
    case 'browse':
      return t('shared.browse')
    case 'download':
      return t('shared.download')
    case 'download-done':
      return t('shared.completed')
    case 'deny':
    case 'revoke':
    case 'ended':
      return t('shared.ended')
    default:
      return ''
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

const isActiveTask = (task: SharedDownloadEvent) =>
  task.status === 'downloading' || task.status === 'paused'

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
  const [range, setRange] = useState<'today' | 'week'>('today')

  const items = activity.filter((entry) => entry.peerId === peerId)
  const tasks = downloads.filter((task) => task.peerId === peerId)
  const activeTasks = tasks.filter(isActiveTask)
  const finishedTasks = tasks.filter((task) => !isActiveTask(task))
  const completedTasks = tasks.filter((task) => task.status === 'done').length
  const transferred = tasks.reduce(
    (sum, task) => sum + (task.status === 'done' ? task.total : task.received),
    0,
  )

  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const weekStart = todayStart - 6 * 24 * 60 * 60 * 1000

  const counts =
    range === 'today'
      ? (() => {
          const buckets = Array.from({ length: 24 }, () => 0)
          for (const entry of items) {
            if (entry.ts >= todayStart) buckets[new Date(entry.ts).getHours()] += 1
          }
          return buckets
        })()
      : (() => {
          const buckets = Array.from({ length: 7 }, () => 0)
          for (const entry of items) {
            if (entry.ts < weekStart) continue
            const day = Math.floor(
              (new Date(entry.ts).setHours(0, 0, 0, 0) - weekStart) / (24 * 60 * 60 * 1000),
            )
            if (day >= 0 && day < 7) buckets[day] += 1
          }
          return buckets
        })()

  const peak = Math.max(...counts)
  const peakIndex = peak > 0 ? counts.indexOf(peak) : -1

  const rangeStart = range === 'today' ? todayStart : weekStart
  const rangeItems = items.filter((entry) => entry.ts >= rangeStart)
  const batches = buildBatches(rangeItems)

  const axisLabels =
    range === 'today'
      ? ['00:00', '06:00', '12:00', '18:00', t('shared.now')]
      : Array.from({ length: 7 }, (_, index) => {
          const date = new Date(weekStart + index * 24 * 60 * 60 * 1000)
          return `${date.getMonth() + 1}/${date.getDate()}`
        })

  const bucketTitle = (index: number) => {
    if (range === 'today') return `${String(index).padStart(2, '0')}:00 · ${counts[index]}`
    const date = new Date(weekStart + index * 24 * 60 * 60 * 1000)
    return `${date.getMonth() + 1}/${date.getDate()} · ${counts[index]}`
  }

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
          <div className="remote-module-heading">
            <h1>{peerName || t('app.peerDevice')}</h1>
            <p>
              {roots.length > 0
                ? t('shared.sharingFolders', { n: roots.length })
                : t('shared.noFolders')}
            </p>
          </div>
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
        <div className="shared-kpi-row">
          <div className="shared-kpi">
            <span className="shared-kpi-icon">
              <Activity size={19} />
            </span>
            <div className="shared-kpi-text">
              <em>{items.length}</em>
              <span>{t('shared.operations')}</span>
            </div>
          </div>
          <div className="shared-kpi">
            <span className="shared-kpi-icon green">
              <Download size={19} />
            </span>
            <div className="shared-kpi-text">
              <em>{tasks.length}</em>
              <span>
                {t('shared.downloadTasks')} · {t('shared.completed')} {completedTasks}
              </span>
            </div>
          </div>
          <div className="shared-kpi">
            <span className="shared-kpi-icon orange">
              <ArrowUpRight size={19} />
            </span>
            <div className="shared-kpi-text">
              <em>{formatSize(transferred)}</em>
              <span>{t('shared.transferred')}</span>
            </div>
          </div>
          <div className="shared-kpi">
            <span className="shared-kpi-icon purple">
              <Gauge size={19} />
            </span>
            <div className="shared-kpi-text">
              <em>{activeTasks.length}</em>
              <span>{t('shared.activeDownloads')}</span>
            </div>
          </div>
        </div>

        <div className="shared-monitor-grid">
          <section className="shared-panel shared-activity-panel">
            <div className="shared-panel-head">
              <div>
                <h3>{t('shared.activity')}</h3>
                <p>
                  {range === 'today'
                    ? t('shared.activityDistribution')
                    : t('shared.weeklyDistribution')}
                </p>
              </div>
              <div className="shared-range-toggle">
                <button
                  type="button"
                  className={range === 'today' ? 'on' : ''}
                  onClick={() => setRange('today')}
                >
                  {t('shared.today')}
                </button>
                <button
                  type="button"
                  className={range === 'week' ? 'on' : ''}
                  onClick={() => setRange('week')}
                >
                  {t('shared.thisWeek')}
                </button>
              </div>
            </div>

            <div className={`shared-histogram ${range}`}>
              {counts.map((count, index) => (
                <i
                  key={index}
                  className={index === peakIndex ? 'on' : ''}
                  style={{
                    height: `${Math.max(count === 0 ? 4 : 12, Math.round((count / Math.max(1, peak)) * 100))}%`,
                  }}
                  title={bucketTitle(index)}
                />
              ))}
            </div>
            <div className={`shared-hist-axis ${range}`}>
              {axisLabels.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>

            <div className="shared-timeline">
              {rangeItems.length === 0 && (
                <div className="shared-panel-empty">{t('shared.rangeEmpty')}</div>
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
                        ? ` – ${shortTime(batch.end)}`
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
                        {kindTag(entry.kind) && (
                          <span className="shared-activity-tag">{kindTag(entry.kind)}</span>
                        )}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          </section>

          <section className="shared-panel shared-queue-panel">
            <div className="shared-panel-head">
              <div>
                <h3>{t('shared.downloadQueue')}</h3>
                <p>{t('shared.realtimeStatus')}</p>
              </div>
              {activeTasks.length > 0 && (
                <span className="shared-panel-badge">
                  {t('shared.inProgress', { n: activeTasks.length })}
                </span>
              )}
            </div>

            <div className="shared-queue-list">
              {tasks.length === 0 && (
                <div className="shared-panel-empty">{t('shared.noDownloads')}</div>
              )}

              {activeTasks.map((task) => {
                const percent = percentOf(task.total, task.received)
                return (
                  <div key={task.id} className={`shared-task ${task.status}`}>
                    <div className="shared-task-main">
                      <div className={`shared-ring ${task.status}`}>
                        <svg width="46" height="46" viewBox="0 0 46 46">
                          <circle className="shared-ring-track" cx="23" cy="23" r="18" />
                          <circle
                            className="shared-ring-fill"
                            cx="23"
                            cy="23"
                            r="18"
                            style={{ strokeDashoffset: 113 - (percent / 100) * 113 }}
                          />
                        </svg>
                        <b>{percent}%</b>
                      </div>
                      <div className="shared-task-info">
                        <strong title={task.fileName}>{task.fileName}</strong>
                        <span>
                          {task.total > 0
                            ? `${formatSize(task.received)} / ${formatSize(task.total)}`
                            : t('shared.received', { size: formatSize(task.received) })}
                        </span>
                      </div>
                      <span className="shared-task-state">{downloadStatus(task.status)}</span>
                    </div>
                    <div className="shared-task-foot">
                      <span>{task.status === 'paused' ? t('shared.paused') : t('shared.downloading')}</span>
                      <span className="shared-task-actions">
                        {task.status === 'downloading' && (
                          <button
                            type="button"
                            className="shared-task-action"
                            onClick={() => onPauseDownload(task.id)}
                          >
                            <Pause size={12} />
                            {t('shared.pause')}
                          </button>
                        )}
                        {task.status === 'paused' && (
                          <button
                            type="button"
                            className="shared-task-action"
                            onClick={() => onResumeDownload(task.id)}
                          >
                            <Play size={12} />
                            {t('shared.resume')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="shared-task-action"
                          onClick={() => onCancelDownload(task.id)}
                        >
                          <X size={12} />
                          {t('common.cancel')}
                        </button>
                      </span>
                    </div>
                  </div>
                )
              })}

              {finishedTasks.map((task) => (
                <div key={task.id} className={`shared-finished-row ${task.status}`}>
                  <span className="shared-finished-icon">
                    {task.status === 'done' ? <CheckCircle2 size={14} /> : <X size={14} />}
                  </span>
                  <div className="shared-finished-main">
                    <strong title={task.fileName}>{task.fileName}</strong>
                    <span>
                      {formatSize(task.total)} · {downloadStatus(task.status)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="shared-finished-remove"
                    onClick={() => onDismissDownload(task.id)}
                  >
                    {t('shared.remove')}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
