import * as React from 'react'
import { Switch as HeroSwitch, type SwitchProps as HeroSwitchProps } from '@heroui/react'

type HeroSwitchBase = Omit<HeroSwitchProps, 'isSelected' | 'onValueChange'>

interface SwitchProps extends HeroSwitchBase {
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
}

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ checked, onCheckedChange, size = 'sm', ...props }, ref) => (
    <HeroSwitch
      ref={ref as never}
      size={size}
      isSelected={checked}
      onValueChange={(value) => onCheckedChange?.(value)}
      {...(props as Record<string, unknown>)}
    />
  ),
)
Switch.displayName = 'Switch'

export { Switch }
