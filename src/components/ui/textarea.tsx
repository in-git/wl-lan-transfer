import * as React from 'react'
import { Textarea as HeroTextarea, type TextAreaProps } from '@heroui/react'
import { cn } from '../../lib/utils'

const Textarea = React.forwardRef<HTMLTextAreaElement, TextAreaProps>(
  ({ className, classNames, radius = 'md', variant = 'bordered', ...props }, ref) => (
    <HeroTextarea
      ref={ref}
      radius={radius}
      variant={variant}
      disableAutosize
      minRows={1}
      className={cn('w-full', className)}
      classNames={{
        base: 'h-full',
        inputWrapper: 'h-full min-h-0',
        input: 'resize-none',
        ...classNames,
      }}
      {...props}
    />
  ),
)
Textarea.displayName = 'Textarea'

export { Textarea }
