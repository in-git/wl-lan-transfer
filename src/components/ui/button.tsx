import * as React from 'react'
import { Button as HeroButton, type ButtonProps as HeroButtonProps } from '@heroui/react'
import { cn } from '../../lib/utils'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link'
  size?: 'default' | 'sm' | 'lg' | 'icon' | 'icon-sm'
}

const VARIANT_MAP: Record<
  NonNullable<ButtonProps['variant']>,
  { color: HeroButtonProps['color']; variant: HeroButtonProps['variant'] }
> = {
  default: { color: 'primary', variant: 'solid' },
  secondary: { color: 'default', variant: 'flat' },
  outline: { color: 'default', variant: 'bordered' },
  ghost: { color: 'default', variant: 'light' },
  destructive: { color: 'danger', variant: 'solid' },
  link: { color: 'primary', variant: 'light' },
}

const SIZE_MAP: Record<NonNullable<ButtonProps['size']>, HeroButtonProps['size']> = {
  default: 'md',
  sm: 'sm',
  lg: 'lg',
  icon: 'md',
  'icon-sm': 'sm',
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', type = 'button', ...props }, ref) => {
    const mapped = VARIANT_MAP[variant]
    return (
      <HeroButton
        ref={ref as never}
        type={type}
        color={mapped.color}
        variant={mapped.variant}
        size={SIZE_MAP[size]}
        radius="md"
        className={cn(
          size === 'icon' && 'h-9 w-9 min-w-9 px-0',
          size === 'icon-sm' && 'h-7 w-7 min-w-7 px-0',
          className,
        )}
        {...(props as Record<string, unknown>)}
      />
    )
  },
)
Button.displayName = 'Button'

export function buttonVariants({ variant = 'default' }: { variant?: ButtonProps['variant'] } = {}) {
  const mapped = VARIANT_MAP[variant]
  return `hero-ui-button color-${mapped.color} variant-${mapped.variant}`
}

export { Button }
