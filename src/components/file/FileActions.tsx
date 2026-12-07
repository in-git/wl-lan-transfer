import type { LucideIcon } from 'lucide-react'
import { Button, type ButtonProps } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'

export interface FileAction {
  /** 图标组件，来自 lucide-react */
  icon: LucideIcon
  /** 传递给图标的额外 props，如 fill="currentColor" */
  iconProps?: Record<string, unknown>
  /** 无障碍 aria-label */
  label: string
  /** Tooltip 提示文字 */
  tooltip: string
  /** 点击回调（原始事件） */
  onClick?: React.MouseEventHandler<HTMLButtonElement>
  /** 是否禁用 */
  disabled?: boolean
  /** 额外按钮类名，如 starred / destructive */
  className?: string
  /** 图标尺寸，默认 14 */
  iconSize?: number
  /** Tooltip side，默认 top */
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right'
  /** 透传给 Button 的额外属性 */
  buttonProps?: Partial<ButtonProps>
}

interface FileActionsProps {
  /** 按钮配置数组 */
  actions: FileAction[]
  /** 额外容器类名，默认 file-actions file-actions-icons */
  className?: string
  /** 自定义容器标签，默认 div */
  as?: 'div' | 'span'
}

export default function FileActions({
  actions,
  className,
  as = 'div',
}: FileActionsProps) {
  const Container = as
  const baseClass = className ?? 'file-actions file-actions-icons'

  return (
    <Container className={baseClass}>
      {actions.map((action, index) => {
        const Icon = action.icon
        const tooltipContent = action.tooltip ? (
          <TooltipContent side={action.tooltipSide ?? 'top'}>{action.tooltip}</TooltipContent>
        ) : null

        // 按钮类名：如果 buttonProps 传了 className 则完整覆盖，否则默认 file-icon-btn + action.className
        const btnClassName =
          action.buttonProps?.className ??
          (action.className ? `file-icon-btn ${action.className}` : 'file-icon-btn')

        const btn = (
          <Button
            key={index}
            variant="ghost"
            size="icon-sm"
            className={btnClassName}
            aria-label={action.label}
            onClick={action.onClick}
            disabled={action.disabled}
            {...action.buttonProps}
          >
            <Icon size={action.iconSize ?? 14} {...(action.iconProps as object)} />
          </Button>
        )

        return action.tooltip ? (
          <Tooltip key={index}>
            <TooltipTrigger asChild>{btn}</TooltipTrigger>
            {tooltipContent}
          </Tooltip>
        ) : (
          btn
        )
      })}
    </Container>
  )
}
