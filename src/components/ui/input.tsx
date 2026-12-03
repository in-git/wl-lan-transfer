import * as React from 'react'
import { Input as HeroInput, type InputProps as HeroInputProps } from '@heroui/react'
import { cn } from '../../lib/utils'

const Input = React.forwardRef<HTMLInputElement, HeroInputProps>(
  ({ className, size = 'sm', radius = 'md', variant = 'bordered', ...props }, ref) => (
    <HeroInput
      ref={ref}
      size={size}
      radius={radius}
      variant={variant}
      className={cn('w-full', className)}
      classNames={{
        inputWrapper: 'h-9 min-h-9 bg-card data-[hover=true]:bg-card',
        input: 'text-sm',
      }}
      {...props}
    />
  ),
)
Input.displayName = 'Input'

export { Input }
