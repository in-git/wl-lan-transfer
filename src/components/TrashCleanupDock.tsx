import { Loader2, X } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { useT } from '../i18n'
import type { TrashCleanupEvent } from '../types'

interface TrashCleanupDockProps {
  tasks: TrashCleanupEvent[]
  onCancel: (taskId: string) => void
}

/** 回收站头部的后台删除队列入口：icon 按钮（带任务数角标）+ 下拉列表，无任务时不显示 */
export default function TrashCleanupDock({ tasks, onCancel }: TrashCleanupDockProps) {
  const t = useT()
  if (tasks.length === 0) return null

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="relative inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={t('ui.cleanupQueueTitle', { count: tasks.length })}
            >
              <Loader2 size={16} className="animate-spin" />
              <span className="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground">
                {tasks.length}
              </span>
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('ui.cleanupQueue')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-[280px]">
        <div className="px-2 py-1 text-[12px] font-medium text-foreground">
          {t('ui.cleanupQueueTitle', { count: tasks.length })}
        </div>
        {tasks.map((task) => (
          <div key={task.taskId} className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
              {task.phase === 'queued'
                ? t('ui.cleanupQueued', { count: task.total })
                : t('ui.cleanupDeleting', { deleted: task.deleted, total: task.total })}
              {task.failed > 0 ? (
                <span className="text-muted-foreground">
                  {' · '}
                  {t('ui.cleanupFailed', { count: task.failed })}
                </span>
              ) : null}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="flex flex-none items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t('ui.cleanupCancel')}
                  onClick={() => onCancel(task.taskId)}
                >
                  <X size={12} />
                  {t('common.cancel')}
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('ui.cleanupCancel')}</TooltipContent>
            </Tooltip>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
