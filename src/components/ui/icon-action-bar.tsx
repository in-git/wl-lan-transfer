import type { MouseEventHandler } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Button } from './button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

export interface IconAction {
  icon: LucideIcon
  iconProps?: Record<string, unknown>
  label: string
  tooltip: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  className?: string
}

interface IconActionBarProps {
  actions: IconAction[]
  className?: string
}

export default function IconActionBar({ actions, className }: IconActionBarProps) {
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
                onClick={action.onClick}
              >
                <Icon size={15} {...(action.iconProps as object)} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{action.tooltip}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
