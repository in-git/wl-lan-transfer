import {
  Activity,
  CheckCircle2,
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

const percentOf = (total: number, received: number) => {
  if (total <= 0) return 0
  return Math.min(100, Math.round((received / total) * 100))
}

const downloadStatus = (status: string) => {
  switch (status) {
    case 'downloading':
      return '下载中'
    case 'paused':
      return '已暂停'
    case 'done':
      return '已完成'
    case 'failed':
      return '中断'
    case 'canceled':
      return '已取消'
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
  const items = activity.filter((entry) => entry.peerId === peerId)
  const tasks = downloads.filter((task) => task.peerId === peerId)
  const activeTasks = tasks.filter(
    (task) => task.status === 'downloading' || task.status === 'paused',
  )

  return (
    <div className="remote-module shared-monitor">
      <header className="remote-module-head">
        <div>
          <h1>{peerName || '远程设备'}</h1>
          <p>对方正在访问你共享的文件夹，可随时断开或取消下载。</p>
        </div>
        <span className="remote-module-badge shared-monitor-badge">
          <Eye size={15} />
          共享中
        </span>
      </header>

      <div className="shared-monitor-roots">
        {roots.length === 0 && <span className="shared-monitor-root">未选择文件夹</span>}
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
              操作轨迹
            </span>
            <em>{items.length}</em>
          </div>
          <div className="shared-activity-list">
            {items.length === 0 && (
              <div className="shared-monitor-empty">对方还没有进行操作</div>
            )}
            {items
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
        </section>

        <section className="shared-monitor-section shared-download-section">
          <div className="shared-monitor-section-head">
            <span>
              <Download size={14} />
              下载队列
            </span>
            <em>{activeTasks.length}</em>
          </div>
          <div className="shared-download-list">
            {tasks.length === 0 && <div className="shared-monitor-empty">暂无下载任务</div>}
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
                          : `已接收 ${formatSize(task.received)}`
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
                          暂停
                        </button>
                      )}
                      {task.status === 'paused' && (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onResumeDownload(task.id)}
                        >
                          <Play size={12} />
                          继续
                        </button>
                      )}
                      {running ? (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onCancelDownload(task.id)}
                        >
                          <X size={12} />
                          取消
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="shared-download-action"
                          onClick={() => onDismissDownload(task.id)}
                        >
                          移除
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

      <div className="shared-monitor-footer">
        <button type="button" className="shared-monitor-back" onClick={onBack}>
          返回
        </button>
        <button
          type="button"
          className="shared-monitor-disconnect"
          onClick={() => onDisconnect(peerId)}
        >
          断开对方访问
        </button>
      </div>
    </div>
  )
}
