import * as React from 'react'
import { Check, Minus } from 'lucide-react'
import { cn } from '../../lib/utils'

interface CheckboxProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'checked' | 'onChange' | 'type'
  > {
  checked?: boolean
  /** 半选状态：部分选中 */
  indeterminate?: boolean
  onCheckedChange?: (checked: boolean) => void
}

/** 受控复选框组件，支持全选 / 半选（indeterminate）模式 */
const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  ({ className, checked = false, indeterminate = false, onCheckedChange, ...props }, ref) => {
    const active = checked || indeterminate
    return (
      <button
        ref={ref}
        type="button"
        role="checkbox"
        aria-checked={indeterminate && !checked ? 'mixed' : checked}
        className={cn(
          'grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border transition-colors outline-none',
          'focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40',
          active
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-transparent hover:bg-muted/60',
          className,
        )}
        onClick={() => onCheckedChange?.(!active)}
        {...props}
      >
        {active ? (
          indeterminate && !checked ? (
            <Minus className="size-3" strokeWidth={3} />
          ) : (
            <Check className="size-3" strokeWidth={3} />
          )
        ) : null}
      </button>
    )
  },
)
Checkbox.displayName = 'Checkbox'

export { Checkbox, type CheckboxProps }
