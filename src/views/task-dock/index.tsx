import type { RemoteDownloadEvent, SharedDownloadEvent } from '../../types'
import { useT } from '../../i18n'
import TaskRow from './TaskRow'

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

/** 底部下载任务队列：同时展示本机下载与共享方入站下载 */
export default function TaskDock({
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
  const t = useT()
  if (remoteTasks.length + sharedTasks.length === 0) return null

  return (
    <section className="task-dock" aria-label={t('task.downloadTasks')}>
      <div className="task-dock-list">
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
    </section>
  )
}
