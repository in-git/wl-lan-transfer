import * as React from 'react'
import { Divider as HeroDivider, type DividerProps } from '@heroui/react'
import { cn } from '../../lib/utils'

const Separator = ({
  className,
  orientation = 'horizontal',
  ...props
}: DividerProps & { orientation?: 'horizontal' | 'vertical' }) => (
  <HeroDivider
    orientation={orientation}
    className={cn('settings-divider bg-divider', className)}
    {...props}
  />
)
Separator.displayName = 'Separator'

export { Separator }
