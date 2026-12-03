import * as React from 'react'
import { Tooltip as HeroTooltip, type TooltipProps as HeroTooltipProps } from '@heroui/react'
import { cn } from '../../lib/utils'

const TooltipTrigger = ({ children }: { children?: React.ReactNode; asChild?: boolean }) => (
  <>{children}</>
)
const TooltipContent = ({ children }: { children?: React.ReactNode; asChild?: boolean }) => (
  <>{children}</>
)
const TooltipDelayContext = React.createContext<number | undefined>(undefined)

const TooltipProvider = ({
  children,
  delayDuration,
}: {
  children?: React.ReactNode
  delayDuration?: number
}) => (
  <TooltipDelayContext.Provider value={delayDuration}>{children}</TooltipDelayContext.Provider>
)

type TooltipProps = Omit<HeroTooltipProps, 'content'> & {
  children?: React.ReactNode
  delayDuration?: number
}

const Tooltip = ({ children, delayDuration: localDelay, ...tooltipProps }: TooltipProps) => {
  const providerDelay = React.useContext(TooltipDelayContext)
  const delayDuration = localDelay ?? providerDelay ?? 120

  let trigger: React.ReactNode = null
  let content: React.ReactNode = null

  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === TooltipTrigger) {
      trigger = (child.props as { children?: React.ReactNode }).children
    }
    if (child.type === TooltipContent) {
      content = (child.props as { children?: React.ReactNode }).children
    }
  })

  return (
    <HeroTooltip
      content={content}
      delay={delayDuration}
      classNames={{
        content: cn('rounded-lg border border-border bg-card px-2 py-1 text-xs text-foreground'),
      }}
      {...tooltipProps}
    >
      {trigger}
    </HeroTooltip>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
