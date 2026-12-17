import { Loader2, X } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import type { TrashCleanupEvent } from '../types'

interface TrashCleanupDockProps {
  tasks: TrashCleanupEvent[]
  onCancel: (taskId: string) => void
}

/** 回收站头部的后台删除队列入口：icon 按钮（带任务数角标）+ 下拉列表，无任务时不显示 */
export default function TrashCleanupDock({ tasks, onCancel }: TrashCleanupDockProps) {
  if (tasks.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`后台删除队列（${tasks.length}）`}
          title="后台删除队列"
        >
          <Loader2 size={16} className="animate-spin" />
          <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground">
            {tasks.length}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[280px]">
        <div className="px-2 py-1 text-[12px] font-medium text-foreground">
          后台删除队列（{tasks.length}）
        </div>
        {tasks.map((task) => (
          <div key={task.taskId} className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
              {task.phase === 'queued'
                ? `排队中 · ${task.total} 个文件待删除`
                : `正在删除：${task.deleted}/${task.total} 个文件`}
              {task.failed > 0 ? (
                <span className="text-muted-foreground"> · 失败 {task.failed}</span>
              ) : null}
            </span>
            <button
              type="button"
              className="flex flex-none items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="取消删除"
              title="取消删除"
              onClick={() => onCancel(task.taskId)}
            >
              <X size={12} />
              取消
            </button>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
