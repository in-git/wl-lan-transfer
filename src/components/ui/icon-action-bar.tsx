import type { MouseEventHandler } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Loader2 } from 'lucide-react'
import { Button } from './button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

export interface IconAction {
  icon: LucideIcon
  iconProps?: Record<string, unknown>
  label: string
  tooltip: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  className?: string
  /** 该操作正在等待后端返回：按钮置灰并显示转圈，避免重复点击 */
  loading?: boolean
  /** 当前操作禁用（如对端离线），不影响其他按钮 */
  disabled?: boolean
}

interface IconActionBarProps {
  actions: IconAction[]
  className?: string
  /** 全局忙碌：禁用整条操作栏的所有按钮（某个操作进行中时） */
  busy?: boolean
}

export default function IconActionBar({ actions, className, busy = false }: IconActionBarProps) {
  return (
    <div className={['icon-action-bar', className].filter(Boolean).join(' ')}>
      {actions.map((action, index) => {
        const Icon = action.icon
        return (
          <Tooltip key={index}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className={['icon-action', action.className].filter(Boolean).join(' ')}
                aria-label={action.label}
                aria-busy={action.loading || undefined}
                disabled={busy || action.disabled || action.loading || undefined}
                onClick={action.onClick}
              >
                {action.loading ? (
                  <Loader2 size={15} className="spin" />
                ) : (
                  <Icon size={15} {...(action.iconProps as object)} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{action.tooltip}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
