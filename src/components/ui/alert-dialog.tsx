import * as React from 'react'
import {
  Button as HeroButton,
  Modal as HeroModal,
  ModalContent as HeroModalContent,
  ModalFooter as HeroModalFooter,
} from '@heroui/react'
import { cn } from '../../lib/utils'

const AlertDialogContext = React.createContext<{ close: () => void }>({ close: () => {} })

function AlertDialog({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}) {
  const close = () => onOpenChange?.(false)
  return (
    <AlertDialogContext.Provider value={{ close }}>
      <HeroModal
        isOpen={Boolean(open)}
        onOpenChange={onOpenChange}
        placement="center"
        size="sm"
        classNames={{ base: 'border border-divider bg-card shadow-xl' }}
      >
        {children}
      </HeroModal>
    </AlertDialogContext.Provider>
  )
}

const AlertDialogTrigger = ({ children }: { children?: React.ReactNode }) => <>{children}</>

const AlertDialogContent = ({
  className,
  children,
}: React.HTMLAttributes<HTMLDivElement>) => (
  <HeroModalContent className={cn('p-6', className)}>{children}</HeroModalContent>
)

const AlertDialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col gap-2 text-left', className)} {...props} />
)

const AlertDialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <HeroModalFooter className={cn('mt-6 flex justify-end gap-2 p-0', className)} {...props} />
)

const AlertDialogTitle = ({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => (
  <h2 className={cn('text-base font-semibold', className)} {...props} />
)

const AlertDialogDescription = ({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) => (
  <p className={cn('text-sm text-muted-foreground', className)} {...props} />
)

const AlertDialogCancel = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, ...props }, ref) => {
  const { close } = React.useContext(AlertDialogContext)
  return (
    <HeroButton
      ref={ref}
      color="primary"
      variant="solid"
      className={cn('settings-footer-btn', className)}
      onPress={() => {
        close()
      }}
      onClick={(event) => {
        onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>)
      }}
      {...(props as Record<string, unknown>)}
    />
  )
})
AlertDialogCancel.displayName = 'AlertDialogCancel'

const AlertDialogAction = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, ...props }, ref) => {
  const { close } = React.useContext(AlertDialogContext)
  return (
    <HeroButton
      ref={ref}
      color="danger"
      variant="light"
      className={cn('settings-footer-btn', className)}
      onPress={() => {
        close()
      }}
      onClick={(event) => {
        onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>)
      }}
      {...(props as Record<string, unknown>)}
    />
  )
})
AlertDialogAction.displayName = 'AlertDialogAction'

export {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
}
