import * as React from 'react'
import { Card as HeroCard, type CardProps as HeroCardProps } from '@heroui/react'
import { cn } from '../../lib/utils'

const Card = React.forwardRef<HTMLDivElement, HeroCardProps>(
  ({ className, ...props }, ref) => (
    <HeroCard
      ref={ref as never}
      className={cn('border border-divider bg-card text-foreground shadow-none', className)}
      {...(props as Record<string, unknown>)}
    />
  ),
)
Card.displayName = 'Card'

const CardHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col gap-1 p-4', className)} {...props} />
)

const CardTitle = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('font-semibold leading-none', className)} {...props} />
)

const CardDescription = ({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) => (
  <p className={cn('text-sm text-muted-foreground', className)} {...props} />
)

const CardContent = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('p-4 pt-0', className)} {...props} />
)

export { Card, CardHeader, CardTitle, CardDescription, CardContent }
